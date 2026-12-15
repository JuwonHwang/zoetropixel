// Service layer for the app: render a clip (or the rest pose) and return every channel as PNG sheets in one
// binary blob, validate an asset, export a full set to a folder.
//
// Blob layout: u32 little-endian length of the meta JSON, the meta JSON (UTF-8), then the PNG files back to back.
// meta.images[name] = [offset, length] relative to the first byte after the JSON.
use crate::export::{self, png_bytes, ramp_lut, ClipMeta, Sheet};
use crate::render::{Ctx, Layers, KINDS};
use crate::spec::{Asset, Style};
use crate::{anim, color::to_hex, render_still};
use rayon::prelude::*;
use serde_json::{json, Value};
use std::path::Path;
use std::time::Instant;

fn gray(v: &[u8], alpha: &[u8]) -> Vec<u8> {
    v.iter().enumerate().flat_map(|(i, g)| [*g, *g, *g, alpha[i * 4 + 3]]).collect()
}

pub fn blob(asset_json: &str, style: &Value, clip: Option<&str>) -> Result<Vec<u8>, String> {
    blob_fx(asset_json, style, clip, |_| Default::default())
}
/// The same, with the FX assets the clip places: `lib` gets the model and returns them with the errors of the ones
/// that cannot be read (folder::fx_lib). The meta's `fx_problems` names placements that are not drawn.
pub fn blob_fx(asset_json: &str, style: &Value, clip: Option<&str>, lib: impl FnOnce(&Asset) -> (crate::fx::Lib, Vec<String>)) -> Result<Vec<u8>, String> {
    let asset = crate::load_asset(asset_json)?;
    let (lib, mut fx_problems) = lib(&asset);
    if let Some(c) = clip.and_then(|c| asset.clips.get(c)) {
        fx_problems.extend(crate::fx::assemble(&asset, c, &lib).missing);
    }
    let st = Style::layered(&asset, style);
    let ctx = Ctx::new(&asset, &st)?;
    let t0 = Instant::now();
    let (frames, held, info): (Vec<Layers>, Vec<bool>, Value) = match clip {
        Some(c) if asset.clips.contains_key(c) => {
            let out = crate::render_clip_fx(&asset, c, &st, &lib)?;
            let cl = &asset.clips[c];
            (out.frames, out.held, json!({ "name": c, "loop": cl.looped, "duration": cl.duration }))
        }
        _ => (vec![render_still(&asset, &st)?], vec![false], Value::Null),
    };
    let render_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let res = st.res as usize;
    let sh = Sheet::new(frames.len(), res, res);
    let (w, h) = (sh.cols * res, sh.rows * res);
    let pack = |f: &(dyn Fn(&Layers) -> Vec<u8> + Sync)| -> Vec<u8> {
        let v: Vec<Vec<u8>> = frames.iter().map(f).collect();
        png_bytes(w, h, &sh.pack(&v.iter().map(|x| x.as_slice()).collect::<Vec<_>>(), 4))
    };
    let mut jobs: Vec<(&str, Box<dyn Fn(&Layers) -> Vec<u8> + Sync>)> = vec![
        ("baked", Box::new(|l: &Layers| l.baked.clone())),
        ("albedo", Box::new(|l: &Layers| l.albedo.clone())),
        ("normal", Box::new(|l: &Layers| l.normal.clone())),
        ("normal_geo", Box::new(|l: &Layers| l.normal_geo.clone())),
        ("emission", Box::new(|l: &Layers| l.emission.clone())),
        ("material", Box::new(|l: &Layers| l.material.clone())),
        ("packed", Box::new(|l: &Layers| export::packed(l))),
        ("ao", Box::new(|l: &Layers| gray(&l.ao, &l.material))),
        ("depth", Box::new(|l: &Layers| gray(&export::depth8(l), &l.material))),
        ("motion", Box::new(|l: &Layers| l.motion.clone())),
    ];
    // trails and particles apart from the body, for runtime lighting (which lights the body maps only)
    if frames.iter().any(Layers::has_fx) {
        let blank = vec![0u8; res * res * 4];
        let b2 = blank.clone();
        jobs.push(("fx", Box::new(move |l: &Layers| if l.has_fx() { l.fx_front.clone() } else { blank.clone() })));
        jobs.push(("fx_back", Box::new(move |l: &Layers| if l.has_fx() { l.fx_back.clone() } else { b2.clone() })));
    }
    let mut pngs: Vec<(String, Vec<u8>)> = jobs.par_iter().map(|(n, f)| (n.to_string(), pack(f.as_ref()))).collect();
    let (lw, lh, lut) = ramp_lut(&ctx);
    pngs.push(("ramps".into(), png_bytes(lw, lh, &lut)));
    let mut images = serde_json::Map::new();
    let mut off = 0usize;
    for (n, d) in &pngs {
        images.insert(n.clone(), json!([off, d.len()]));
        off += d.len();
    }
    let meta = json!({
        "asset": asset.name, "frame": res, "sheet": { "w": w, "h": h, "cols": sh.cols, "rows": sh.rows },
        "frames": frames.len(), "held": held, "fps": 60, "clip": info, "render_ms": render_ms,
        "images": images, "ramps": { "w": lw, "h": lh },
        "materials": ctx.mats.iter().enumerate().map(|(i, m)| json!({ "id": i, "name": m.name, "kind": KINDS[m.kind as usize], "ramp": m.ramp.iter().map(|c| to_hex(*c)).collect::<Vec<_>>(), "base": m.base, "outline": to_hex(m.outline) })).collect::<Vec<_>>(),
        "style": serde_json::to_value(&st).unwrap(),
        "conventions": export::conventions(&ctx),
        "fx_problems": fx_problems,
    });
    let mj = serde_json::to_vec(&meta).unwrap();
    let mut out = Vec::with_capacity(4 + mj.len() + off);
    out.extend_from_slice(&(mj.len() as u32).to_le_bytes());
    out.extend_from_slice(&mj);
    for (_, d) in pngs {
        out.extend_from_slice(&d);
    }
    Ok(out)
}

/// Errors of an asset document and its size figures.
pub fn check(asset_json: &str) -> Result<Value, String> {
    let asset = crate::load_asset(asset_json)?;
    let st = Style::layered(&asset, &json!({}));
    let ctx = Ctx::new(&asset, &st)?;
    let mut clips = Vec::new();
    for (n, c) in &asset.clips {
        let p = anim::Player::new(&asset, c, st.res as f32).map_err(|e| format!("clip {n}: {e}"))?;
        clips.push(json!({ "name": n, "frames": p.frame_count(), "loop": c.looped, "duration": c.duration, "desc": c.desc }));
    }
    let prims = ctx.compile(&asset, &anim::rest_frame(&asset, st.res as f32)?).0.prims.len();
    Ok(json!({ "name": asset.name, "bones": asset.bones.len(), "shapes": asset.shapes.len(), "instances": prims, "materials": asset.materials.len(), "clips": clips }))
}

/// Every clip (or the named ones) with all channels, meta, GIF previews, the asset document and the reference shader.
pub fn export_all(asset: &Asset, lib: &crate::fx::Lib, st: &Style, dir: &Path, base: &str, only: Option<&[String]>, single_frames: bool, gif_scale: usize, bg: Option<[u8; 3]>) -> Result<Value, String> {
    let res = st.res as usize;
    let ctx = Ctx::new(asset, st)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut frames = Vec::new();
    let mut metas = Vec::new();
    for name in asset.clips.keys() {
        if only.map(|o| !o.contains(name)).unwrap_or(false) {
            continue;
        }
        let c = crate::render_clip_fx(asset, name, st, lib)?;
        let fr: Vec<&[u8]> = c.frames.iter().map(|l| l.baked.as_slice()).collect();
        export::write_gif(&dir.join(format!("{base}_{name}.gif")), &fr, res, res, gif_scale, bg)?;
        if single_frames {
            for (i, l) in c.frames.iter().enumerate() {
                export::write_png(&dir.join("frames").join(format!("{base}_{name}_{i:03}.png")), res, res, &l.baked, png::ColorType::Rgba, png::BitDepth::Eight, true)?;
            }
        }
        metas.push(ClipMeta { name: name.clone(), from: frames.len(), count: c.frames.len(), looped: asset.clips[name].looped, durations_ms: vec![1000.0 / 60.0; c.frames.len()] });
        frames.extend(c.frames);
    }
    if frames.is_empty() {
        frames.push(render_still(asset, st)?);
        metas.push(ClipMeta { name: "rest".into(), from: 0, count: 1, looped: false, durations_ms: vec![1000.0 / 60.0] });
    }
    let meta = export::write_set(dir, base, asset, &ctx, &frames, &metas)?;
    std::fs::write(dir.join(format!("{base}.asset.json")), serde_json::to_string_pretty(asset).unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("relight.glsl"), crate::relight::GLSL).map_err(|e| e.to_string())?;
    Ok(meta)
}

/// The figure of the palette preview: an asset's rest pose from a quarter view, drawn with a palette (empty = its
/// own colors) and cropped to its drawn pixels, as a PNG. With `seed`, every material's hue is first turned by an
/// amount drawn from the seed (the preview for "the agent decides": any colors may come).
pub fn palette_sample(asset_json: &str, palette: &[String], seed: Option<u64>) -> Result<Vec<u8>, String> {
    use crate::color::{from_oklch, parse_hex, to_oklch};
    let mut asset = crate::load_asset(asset_json)?;
    if let Some(mut s) = seed {
        let turn = |hex: &str, deg: f32| {
            let [l, c, h] = to_oklch(parse_hex(hex));
            to_hex(from_oklch(l, c, (h + deg) % 360.0))
        };
        for m in asset.materials.values_mut() {
            s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let deg = (s >> 40) as f32 / (1u64 << 24) as f32 * 360.0;
            m.color = turn(&m.color, deg);
            if let Some(r) = m.ramp.as_mut() {
                r.iter_mut().for_each(|c| *c = turn(c, deg));
            }
        }
    }
    let s = crate::project::RenderSettings { height: 32, elev: 30.0, palette: palette.to_vec(), ..Default::default() };
    let l = render_still(&asset, &Style::layered(&asset, &s.style_for(25.0)))?;
    let solid = |x: usize, y: usize| l.baked[(y * l.w + x) * 4 + 3] > 0;
    let (mut x0, mut y0, mut x1, mut y1) = (l.w, l.h, 0, 0);
    for y in 0..l.h {
        for x in 0..l.w {
            if solid(x, y) {
                (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
            }
        }
    }
    if x0 > x1 {
        return Ok(png_bytes(1, 1, &[0; 4]));
    }
    let (w, h) = (x1 - x0 + 1, y1 - y0 + 1);
    let mut out = Vec::with_capacity(w * h * 4);
    for y in y0..=y1 {
        out.extend_from_slice(&l.baked[(y * l.w + x0) * 4..(y * l.w + x1 + 1) * 4]);
    }
    Ok(png_bytes(w, h, &out))
}
