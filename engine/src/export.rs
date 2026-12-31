// Output files: PNG channels, sprite sheets, metadata, GIF previews.
use crate::color::to_hex;
use crate::render::{Ctx, Layers, KINDS, RAMP_MAX};
use crate::spec::Asset;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

pub fn write_png(path: &Path, w: usize, h: usize, data: &[u8], color: png::ColorType, depth: png::BitDepth, srgb: bool) -> Result<(), String> {
    // encoded in memory and swapped in whole: a failed encode leaves no broken file behind
    let mut bytes = Vec::new();
    let mut enc = png::Encoder::new(&mut bytes, w as u32, h as u32);
    enc.set_color(color);
    enc.set_depth(depth);
    if srgb {
        enc.set_srgb(png::SrgbRenderingIntent::Perceptual);
    }
    // a data texture carries no gAMA, sRGB or ICC chunk: decoders that honor such a chunk would convert the bytes.
    // Its meaning is recorded in the meta JSON (conventions.color_space).
    let mut wr = enc.write_header().map_err(|e| e.to_string())?;
    wr.write_image_data(data).map_err(|e| e.to_string())?;
    wr.finish().map_err(|e| e.to_string())?;
    crate::folder::write_atomic(path, &bytes)
}
pub fn png_bytes(w: usize, h: usize, rgba: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut wr = enc.write_header().unwrap();
        wr.write_image_data(rgba).unwrap();
    }
    out
}

/// Frames laid out in a grid, left to right, top to bottom.
pub struct Sheet {
    pub cols: usize,
    pub rows: usize,
    pub fw: usize,
    pub fh: usize,
}
impl Sheet {
    pub fn new(n: usize, fw: usize, fh: usize) -> Sheet {
        let cols = ((n as f32).sqrt().ceil() as usize).max(1);
        Sheet { cols, rows: n.div_ceil(cols).max(1), fw, fh }
    }
    pub fn pack(&self, frames: &[&[u8]], ch: usize) -> Vec<u8> {
        let (w, h) = (self.cols * self.fw, self.rows * self.fh);
        let mut out = vec![0u8; w * h * ch];
        for (i, f) in frames.iter().enumerate() {
            let (cx, cy) = (i % self.cols, i / self.cols);
            for y in 0..self.fh {
                let d = ((cy * self.fh + y) * w + cx * self.fw) * ch;
                out[d..d + self.fw * ch].copy_from_slice(&f[y * self.fw * ch..(y + 1) * self.fw * ch]);
            }
        }
        out
    }
}

/// Ramp lookup texture: one row per material, 16 px wide.
/// x 0..7 = ramp colors dark → light (last color repeated), x 8 = (ramp length, base index, kind id) as byte values,
/// x 9 = (emission * 255, gloss * 255, 0), x 10 = outline color.
pub fn ramp_lut(ctx: &Ctx) -> (usize, usize, Vec<u8>) {
    let h = ctx.mats.len().max(1);
    let mut d = vec![0u8; 16 * h * 4];
    for (y, m) in ctx.mats.iter().enumerate() {
        let mut put = |x: usize, c: [u8; 3]| {
            let i = (y * 16 + x) * 4;
            d[i..i + 4].copy_from_slice(&[c[0], c[1], c[2], 255]);
        };
        for x in 0..RAMP_MAX {
            put(x, m.ramp[x.min(m.ramp.len() - 1)]);
        }
        put(8, [m.ramp.len() as u8, m.base as u8, m.kind]);
        put(9, [(m.emission.clamp(0.0, 1.0) * 255.0) as u8, (m.gloss.clamp(0.0, 1.0) * 255.0) as u8, 0]);
        put(10, m.outline);
    }
    (16, h, d)
}

pub fn depth8(l: &Layers) -> Vec<u8> {
    l.depth.iter().map(|d| (d >> 8) as u8).collect()
}
/// Packed data texture: R = AO, G = depth (8 bit), B = material id + flags * 32, A = 255 where solid.
/// Alpha is only 0 or 255 so that loaders which premultiply alpha do not change the data.
pub fn packed(l: &Layers) -> Vec<u8> {
    let n = l.w * l.h;
    let mut o = vec![0u8; n * 4];
    for i in 0..n {
        if l.material[i * 4 + 3] == 0 {
            continue;
        }
        o[i * 4] = l.ao[i];
        o[i * 4 + 1] = (l.depth[i] >> 8) as u8;
        o[i * 4 + 2] = (l.material[i * 4] & 31) | (l.material[i * 4 + 2] << 5);
        o[i * 4 + 3] = 255;
    }
    o
}

pub fn conventions(ctx: &Ctx) -> Value {
    json!({
        "pixel_origin": "top-left, x right, y down",
        "pivot_px": [ctx.pivot[0] * ctx.style.res as f32, ctx.pivot[1] * ctx.style.res as f32],
        "pivot_note": "model ground point under the rest pose; the same pixel in every frame and channel",
        "camera": { "projection": ctx.style.projection, "angle_deg": ctx.style.angle, "elev_deg": ctx.style.elev, "units_per_pixel": ctx.px() },
        "color_space": { "baked": "sRGB", "albedo": "sRGB", "emission": "sRGB", "ramps": "sRGB", "normal": "linear", "depth": "linear", "ao": "linear", "material": "linear (byte values)", "packed": "linear" },
        "sampling": "nearest; do not generate mipmaps or compress data textures",
        "normal": { "space": "view", "encoding": "rgb = n * 0.5 + 0.5", "x": "right", "y": "up (OpenGL / Godot 2D / Unity convention; invert G for DirectX-style)", "z": "toward the viewer" },
        "depth": { "bits": 16, "meaning": "value/65535 = 0.5 + d / range_px, d = pixels toward the viewer from the pivot plane", "range_px": ctx.style.res, "empty": 0 },
        "ao": "255 = open, 0 = fully occluded; applies to ambient light only",
        "motion": { "encoding": "r, g = (127.5 + 8 * pixels) / 255", "meaning": "screen motion of the surface point since the previous frame of the clip, x right, y down", "range_px": 15.9 },
        "material": { "r": "material id = row of the ramp texture", "g": "gloss 0-255", "b": "flags: 1 outline, 2 inner line, 4 unlit", "a": "alpha (0 or 255)" },
        "packed": { "r": "ao", "g": "depth, 8 bit", "b": "material id (low 5 bits) + flags * 32", "a": "255 when filled, 0 when empty" },
        "ramps": { "layout": "one row per material, 16 px wide", "x0_7": "ramp dark to light", "x8": "(length, base index, kind id) as byte values", "x9": "(emission, gloss, 0)", "x10": "outline color", "kinds": KINDS },
        "light": { "baked_key_light_dir": ctx.style.light, "space": "view (x right, y up, z toward the viewer)" },
    })
}

pub struct ClipMeta {
    pub name: String,
    pub from: usize,
    pub count: usize,
    pub looped: bool,
    pub durations_ms: Vec<f32>,
}

/// Write one sheet set: every channel as a PNG with the same layout, plus meta JSON. Returns the meta.
pub fn write_set(dir: &Path, base: &str, asset: &Asset, ctx: &Ctx, frames: &[Layers], clips: &[ClipMeta]) -> Result<Value, String> {
    let res = ctx.style.res as usize;
    let sh = Sheet::new(frames.len(), res, res);
    let (w, h) = (sh.cols * res, sh.rows * res);
    let rgba = |f: fn(&Layers) -> &Vec<u8>| -> Vec<u8> { sh.pack(&frames.iter().map(|l| f(l).as_slice()).collect::<Vec<_>>(), 4) };
    let p = |s: &str| dir.join(format!("{base}{s}.png"));
    write_png(&p(""), w, h, &rgba(|l| &l.baked), png::ColorType::Rgba, png::BitDepth::Eight, true)?;
    write_png(&p("_albedo"), w, h, &rgba(|l| &l.albedo), png::ColorType::Rgba, png::BitDepth::Eight, true)?;
    write_png(&p("_normal"), w, h, &rgba(|l| &l.normal), png::ColorType::Rgba, png::BitDepth::Eight, false)?;
    write_png(&p("_normal_geo"), w, h, &rgba(|l| &l.normal_geo), png::ColorType::Rgba, png::BitDepth::Eight, false)?;
    write_png(&p("_emission"), w, h, &rgba(|l| &l.emission), png::ColorType::Rgba, png::BitDepth::Eight, true)?;
    write_png(&p("_material"), w, h, &rgba(|l| &l.material), png::ColorType::Rgba, png::BitDepth::Eight, false)?;
    write_png(&p("_motion"), w, h, &rgba(|l| &l.motion), png::ColorType::Rgba, png::BitDepth::Eight, false)?;
    let packs: Vec<Vec<u8>> = frames.iter().map(packed).collect();
    write_png(&p("_packed"), w, h, &sh.pack(&packs.iter().map(|v| v.as_slice()).collect::<Vec<_>>(), 4), png::ColorType::Rgba, png::BitDepth::Eight, false)?;
    let aos: Vec<&[u8]> = frames.iter().map(|l| l.ao.as_slice()).collect();
    write_png(&p("_ao"), w, h, &sh.pack(&aos, 1), png::ColorType::Grayscale, png::BitDepth::Eight, false)?;
    let alphas: Vec<Vec<u8>> = frames.iter().map(|l| l.baked.chunks(4).map(|c| c[3]).collect()).collect();
    write_png(&p("_alpha"), w, h, &sh.pack(&alphas.iter().map(|v| v.as_slice()).collect::<Vec<_>>(), 1), png::ColorType::Grayscale, png::BitDepth::Eight, false)?;
    let deps: Vec<Vec<u8>> = frames.iter().map(|l| l.depth.iter().flat_map(|d| d.to_be_bytes()).collect()).collect();
    write_png(&p("_depth"), w, h, &sh.pack(&deps.iter().map(|v| v.as_slice()).collect::<Vec<_>>(), 2), png::ColorType::Grayscale, png::BitDepth::Sixteen, false)?;
    let (lw, lh, lut) = ramp_lut(ctx);
    write_png(&p("_ramps"), lw, lh, &lut, png::ColorType::Rgba, png::BitDepth::Eight, true)?;
    let mut palette: Vec<String> = Vec::new();
    for m in &ctx.mats {
        for c in m.ramp.iter().chain([&m.outline]) {
            let hx = to_hex(*c);
            if !palette.contains(&hx) {
                palette.push(hx);
            }
        }
    }
    let meta = json!({
        "format": "zoetropixel-sprite", "version": 1,
        "asset": asset.name,
        "frame": { "w": res, "h": res }, "sheet": { "w": w, "h": h, "cols": sh.cols, "rows": sh.rows },
        "fps": 60,
        "images": { "baked": format!("{base}.png"), "albedo": format!("{base}_albedo.png"), "normal": format!("{base}_normal.png"), "normal_geo": format!("{base}_normal_geo.png"), "alpha": format!("{base}_alpha.png"), "depth": format!("{base}_depth.png"), "ao": format!("{base}_ao.png"), "emission": format!("{base}_emission.png"), "material": format!("{base}_material.png"), "motion": format!("{base}_motion.png"), "packed": format!("{base}_packed.png"), "ramps": format!("{base}_ramps.png") },
        "frames": (0..frames.len()).map(|i| json!({ "x": (i % sh.cols) * res, "y": (i / sh.cols) * res })).collect::<Vec<_>>(),
        "clips": clips.iter().map(|c| json!({ "name": c.name, "from": c.from, "count": c.count, "loop": c.looped, "durations_ms": c.durations_ms })).collect::<Vec<_>>(),
        "materials": ctx.mats.iter().enumerate().map(|(i, m)| json!({ "id": i, "name": m.name, "kind": KINDS[m.kind as usize], "ramp": m.ramp.iter().map(|c| to_hex(*c)).collect::<Vec<_>>(), "base": m.base, "outline": to_hex(m.outline), "emission": m.emission, "gloss": m.gloss })).collect::<Vec<_>>(),
        "palette": palette,
        "conventions": conventions(ctx),
    });
    fs::write(dir.join(format!("{base}.json")), serde_json::to_string_pretty(&meta).unwrap()).map_err(|e| e.to_string())?;
    Ok(meta)
}

/// Animated GIF of RGBA frames at an integer scale, on an optional background color (None = transparent).
/// Which frames a GIF keeps and each one's delay (1/100 s), for frames shown `ms` each.
/// Browsers show a delay under 2 (20 ms) as 100 ms, so no kept frame gets less: a frame that would start less than
/// 2 cs after the previous kept one is dropped (60 fps becomes about 50 fps). Delays come from the running total,
/// so rounding never adds up and the GIF lasts as long as the frames.
pub fn gif_schedule(ms: &[f64]) -> Vec<(usize, u16)> {
    let mut start = 0.0;
    let mut kept: Vec<(usize, i64)> = Vec::new();
    for (i, m) in ms.iter().enumerate() {
        let cs = (start / 10.0f64).round() as i64;
        if kept.last().map_or(true, |&(_, at)| cs - at >= 2) {
            kept.push((i, cs));
        }
        start += m.max(0.0);
    }
    let end = (start / 10.0).round() as i64;
    (0..kept.len())
        .map(|k| {
            let next = kept.get(k + 1).map_or(end, |n| n.1);
            (kept[k].0, (next - kept[k].1).clamp(2, u16::MAX as i64) as u16)
        })
        .collect()
}

pub fn write_gif(path: &Path, frames: &[&[u8]], w: usize, h: usize, scale: usize, bg: Option<[u8; 3]>) -> Result<(), String> {
    use std::collections::HashMap;
    let mut pal: Vec<[u8; 3]> = vec![bg.unwrap_or([0, 0, 0])];
    let mut idx: HashMap<[u8; 3], u8> = HashMap::new();
    let mut imgs = Vec::new();
    for f in frames {
        let mut im = vec![0u8; w * scale * h * scale];
        for y in 0..h {
            for x in 0..w {
                let p = &f[(y * w + x) * 4..(y * w + x) * 4 + 4];
                let k = if p[3] < 128 {
                    0
                } else {
                    let c = [p[0], p[1], p[2]];
                    match idx.get(&c) {
                        Some(k) => *k,
                        None => {
                            if pal.len() >= 256 {
                                // nearest existing color when the clip has more than 255 colors
                                let mut b = 1;
                                let mut bd = i32::MAX;
                                for (j, q) in pal.iter().enumerate().skip(1) {
                                    let d = (q[0] as i32 - c[0] as i32).pow(2) + (q[1] as i32 - c[1] as i32).pow(2) + (q[2] as i32 - c[2] as i32).pow(2);
                                    if d < bd {
                                        bd = d;
                                        b = j;
                                    }
                                }
                                b as u8
                            } else {
                                pal.push(c);
                                idx.insert(c, (pal.len() - 1) as u8);
                                (pal.len() - 1) as u8
                            }
                        }
                    }
                };
                for sy in 0..scale {
                    let row = (y * scale + sy) * w * scale + x * scale;
                    im[row..row + scale].fill(k);
                }
            }
        }
        imgs.push(im);
    }
    let mut flat: Vec<u8> = pal.iter().flatten().copied().collect();
    flat.resize(256 * 3, 0);
    // encoded in memory and swapped in whole, like write_png
    let mut bytes = Vec::new();
    {
        let mut enc = gif::Encoder::new(&mut bytes, (w * scale) as u16, (h * scale) as u16, &flat).map_err(|e| e.to_string())?;
        enc.set_repeat(gif::Repeat::Infinite).map_err(|e| e.to_string())?;
        // the frames are 60 fps engine frames
        for (i, delay) in gif_schedule(&vec![1000.0 / crate::anim::FPS as f64; imgs.len()]) {
            let mut fr = gif::Frame::default();
            fr.width = (w * scale) as u16;
            fr.height = (h * scale) as u16;
            fr.buffer = std::borrow::Cow::Borrowed(&imgs[i]);
            fr.delay = delay;
            fr.dispose = gif::DisposalMethod::Background;
            if bg.is_none() {
                fr.transparent = Some(0);
            }
            enc.write_frame(&fr).map_err(|e| e.to_string())?;
        }
    }
    crate::folder::write_atomic(path, &bytes)
}
