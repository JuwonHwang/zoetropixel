// Directional sprite sheet of a project: every requested clip in every requested direction, sampled from the
// engine's 60 fps to the output frame rate, packed in the layout the board stores and exports (see src/app/sheet.js).
use crate::render::{Ctx, Layers, Stable};
use crate::spec::{Asset, Style};
use crate::{anim, project::RenderSettings, render};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Neither side of a stored sheet passes this many pixels (canvas and game-engine texture limits).
pub const SHEET_MAX: usize = 8192;
pub const DIRS: [&str; 8] = ["s", "sw", "w", "nw", "n", "ne", "e", "se"];

/// A clip as it is in a sheet: the same in every direction.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ClipOut {
    pub name: String,
    /// Output frames per direction.
    pub frames: usize,
    pub fps: u32,
    /// Playback length of one pass (the clip's own length; each frame is shown duration_ms / frames).
    pub duration_ms: f32,
    #[serde(rename = "loop")]
    pub looped: bool,
}

pub fn norm_angle(a: f32) -> i32 {
    ((a.round() as i32 % 360) + 360) % 360
}
/// Direction key in sheet tags: compass name for multiples of 45, else "a<degrees>" (same as the board's dirKeyOf).
pub fn dir_key(a: f32) -> String {
    let n = norm_angle(a);
    if n % 45 == 0 {
        DIRS[(n / 45) as usize].to_string()
    } else {
        format!("a{n}")
    }
}
pub fn pack_cols(w: usize, n: usize) -> usize {
    (SHEET_MAX / w.max(1)).min(n).max(1)
}

/// Which of a clip's `total` engine frames (60 per second) become output frames at `fps`.
/// The clip keeps its length: N = round(seconds * fps) output frames, frame i shows the engine frame at
/// i / N of the clip, and each is on screen for seconds / N (see `frame_ms`). A loop therefore closes with the
/// same step as between any two frames. A clip that plays once ends on its last engine frame.
pub fn sample(total: usize, fps: u32, looped: bool) -> Vec<usize> {
    let total = total.max(1);
    let n = ((total as f64 / anim::FPS as f64 * fps.clamp(1, 60) as f64).round() as usize).clamp(1, total);
    let mut out: Vec<usize> = (0..n).map(|i| ((i as f64 * total as f64 / n as f64).round() as usize).min(total - 1)).collect();
    if !looped && n > 1 {
        out[n - 1] = total - 1;
    }
    out
}
/// How long one of `n` output frames of a clip of `total` engine frames stays on screen.
pub fn frame_ms(total: usize, n: usize) -> f64 {
    total.max(1) as f64 * 1000.0 / anim::FPS as f64 / n.max(1) as f64
}

/// The output frames of one clip in one direction. Band stabilization runs over the output frames, in order;
/// for a loop the last output frame is rendered first so the seam is stabilized too.
pub fn clip_frames(asset: &Asset, clip: &str, style: &Style, fps: u32) -> Result<Vec<Layers>, String> {
    clip_render(asset, clip, style, fps).map(|x| x.0)
}
/// The same, with the clip's length in engine frames.
pub fn clip_render(asset: &Asset, clip: &str, style: &Style, fps: u32) -> Result<(Vec<Layers>, usize), String> {
    let c = asset.clips.get(clip).ok_or(format!("clip {clip} does not exist"))?;
    let ctx = Ctx::new(asset, style)?;
    let player = anim::Player::new(asset, c, style.res as f32)?;
    let baked = player.bake();
    let picks = sample(baked.len(), fps, c.looped);
    if !style.stable {
        return Ok((picks.par_iter().map(|&i| render::render(&ctx, asset, &baked[i], None)).collect(), baked.len()));
    }
    let mut st = Stable::default();
    if c.looped {
        if let Some(&i) = picks.last() {
            render::render(&ctx, asset, &baked[i], Some(&mut st));
        }
    }
    Ok((picks.iter().map(|&i| render::render(&ctx, asset, &baked[i], Some(&mut st))).collect(), baked.len()))
}

pub struct Sheet {
    pub w: usize,
    pub h: usize,
    pub frames: usize,
    pub cols: usize,
    /// PNG files of the three channels, same layout.
    pub baked: Vec<u8>,
    pub albedo: Vec<u8>,
    pub normal: Vec<u8>,
    /// Sheet description in the board's format (w, h, frames, cols, tags, ms) with direction and timing per tag.
    pub meta: Value,
    pub clips: Vec<ClipOut>,
}
impl Sheet {
    pub fn size(&self) -> (usize, usize) {
        (self.cols * self.w, self.frames.div_ceil(self.cols) * self.h)
    }
}

fn pack(frames: &[&[u8]], w: usize, h: usize, cols: usize) -> Vec<u8> {
    let (sw, rows) = (cols * w, frames.len().div_ceil(cols));
    let mut out = vec![0u8; sw * rows * h * 4];
    for (i, f) in frames.iter().enumerate() {
        let (cx, cy) = (i % cols, i / cols);
        for y in 0..h {
            let d = ((cy * h + y) * sw + cx * w) * 4;
            out[d..d + w * 4].copy_from_slice(&f[y * w * 4..(y + 1) * w * 4]);
        }
    }
    out
}

/// Renders the sheet. `cancelled` is asked between directions; a cancelled render returns an error.
/// Clips are laid out in the order of the settings, directions in the order of `angles`; no clips = one still
/// frame per direction, tagged idle_<direction> like the board's stills.
pub fn render(asset: &Asset, s: &RenderSettings, cancelled: &(dyn Fn() -> bool + Sync)) -> Result<Sheet, String> {
    s.validate()?;
    let res = s.height as usize;
    struct Unit {
        clip: Option<usize>,
        angle: f32,
    }
    let mut units = Vec::new();
    if s.clips.is_empty() {
        units.extend(s.angles.iter().map(|&angle| Unit { clip: None, angle }));
    } else {
        for (ci, c) in s.clips.iter().enumerate() {
            if !asset.clips.contains_key(&c.id) {
                return Err(format!("the asset has no clip named {}", c.id));
            }
            units.extend(s.angles.iter().map(|&angle| Unit { clip: Some(ci), angle }));
        }
    }
    let done: Vec<Result<(Vec<Layers>, usize), String>> = units
        .par_iter()
        .map(|u| {
            if cancelled() {
                return Err("cancelled".to_string());
            }
            let st = Style::layered(asset, &s.style_for(u.angle));
            match u.clip {
                Some(ci) => clip_render(asset, &s.clips[ci].id, &st, s.clips[ci].out_fps()),
                None => Ok((vec![crate::render_still(asset, &st)?], 1)),
            }
        })
        .collect();
    if cancelled() {
        return Err("cancelled".into());
    }
    let mut all: Vec<Layers> = Vec::new();
    let (mut tags, mut ms, mut clips) = (Vec::new(), Vec::new(), Vec::new());
    for (u, r) in units.iter().zip(done) {
        let (fr, total) = r?;
        let (from, n) = (all.len(), fr.len());
        let key = dir_key(u.angle);
        match u.clip {
            Some(ci) => {
                let c = &s.clips[ci];
                let (fps, looped) = (c.out_fps(), asset.clips[&c.id].looped);
                tags.push(json!({ "name": format!("{}_{key}", c.id), "from": from, "to": from + n - 1, "angle": u.angle, "clip": c.id, "dir": key, "loop": looped, "fps": fps }));
                let each = (frame_ms(total, n) * 1000.0).round() / 1000.0;
                ms.extend(std::iter::repeat(each).take(n));
                if !clips.iter().any(|x: &ClipOut| x.name == c.id) {
                    clips.push(ClipOut { name: c.id.clone(), frames: n, fps, duration_ms: (total as f32 * 1000.0 / anim::FPS * 100.0).round() / 100.0, looped });
                }
            }
            None => {
                tags.push(json!({ "name": format!("idle_{key}"), "from": from, "to": from, "angle": u.angle, "dir": key, "loop": false, "fps": 0 }));
                ms.push(1000.0);
            }
        }
        all.extend(fr);
    }
    if all.len() > crate::project::MAX_FRAMES {
        return Err(format!("the sheet would hold {} frames (limit {}); use fewer directions, shorter clips or a lower fps", all.len(), crate::project::MAX_FRAMES));
    }
    let cols = pack_cols(res, all.len());
    let (sw, sh) = (cols * res, all.len().div_ceil(cols) * res);
    let png = |f: fn(&Layers) -> &Vec<u8>| crate::export::png_bytes(sw, sh, &pack(&all.iter().map(|l| f(l).as_slice()).collect::<Vec<_>>(), res, res, cols));
    let pivot = [(asset.view.pivot[0] * res as f32).round(), (asset.view.pivot[1] * res as f32).round()];
    let meta = json!({
        "w": res, "h": res, "frames": all.len(), "cols": cols, "tags": tags, "ms": ms,
        "engine": { "fps": anim::FPS, "elev": s.elev, "pivot": pivot, "clips": clips, "angles": s.angles },
    });
    Ok(Sheet { w: res, h: res, frames: all.len(), cols, baked: png(|l| &l.baked), albedo: png(|l| &l.albedo), normal: png(|l| &l.normal), meta, clips })
}

/// Game files of a sheet: `<name>.png` (+ `_albedo.png`, `_n.png`) and `<name>.json`.
/// `only`: clips to keep (None = all). The JSON names every animation with its direction, frame range, frame
/// rate, playback length and loop setting.
pub fn export(asset: &Asset, s: &RenderSettings, dir: &std::path::Path, name: &str, only: Option<&[String]>, albedo: bool, normal: bool, version: u32) -> Result<Value, String> {
    let mut s = s.clone();
    if let Some(o) = only {
        s.clips.retain(|c| o.contains(&c.id));
    }
    let sh = render(asset, &s, &|| false)?;
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let write = |file: String, bytes: &[u8]| std::fs::write(dir.join(&file), bytes).map(|_| file.clone()).map_err(|e| format!("{}: {e}", dir.join(&file).display()));
    let image = write(format!("{name}.png"), &sh.baked)?;
    let alb = if albedo { Some(write(format!("{name}_albedo.png"), &sh.albedo)?) } else { None };
    let nm = if normal { Some(write(format!("{name}_n.png"), &sh.normal)?) } else { None };
    let tags = sh.meta["tags"].as_array().cloned().unwrap_or_default();
    let mut dirs: Vec<Value> = Vec::new();
    for t in &tags {
        if !dirs.iter().any(|d| d["key"] == t["dir"]) {
            dirs.push(json!({ "key": t["dir"], "angle": t["angle"] }));
        }
    }
    let anims: Vec<Value> = tags
        .iter()
        .map(|t| {
            let (from, to) = (t["from"].as_u64().unwrap_or(0), t["to"].as_u64().unwrap_or(0));
            let n = to - from + 1;
            let fps = t["fps"].as_u64().unwrap_or(0);
            json!({ "name": t["name"], "clip": t.get("clip").cloned().unwrap_or(Value::Null), "direction": t["dir"], "angle": t["angle"], "from": from, "to": to, "frames": n,
                "fps": fps, "durationMs": (from..=to).map(|i| sh.meta["ms"][i as usize].as_f64().unwrap_or(0.0)).sum::<f64>().round(), "loop": t["loop"] })
        })
        .collect();
    let (w, h) = sh.size();
    let mut meta = json!({
        "format": "zoetropixel-sheet", "version": 1,
        "image": image, "frameWidth": sh.w, "frameHeight": sh.h, "columns": sh.cols, "rows": sh.frames.div_ceil(sh.cols), "sheetWidth": w, "sheetHeight": h,
        "frames": (0..sh.frames).map(|i| json!({ "x": (i % sh.cols) * sh.w, "y": (i / sh.cols) * sh.h, "ms": sh.meta["ms"][i] })).collect::<Vec<_>>(),
        "tags": tags.iter().map(|t| json!({ "name": t["name"], "from": t["from"], "to": t["to"] })).collect::<Vec<_>>(),
        "directions": dirs, "animations": anims,
        "camera": { "elev": s.elev, "angleNote": "0 = facing the camera, 90 = facing screen left" },
        "pivot": sh.meta["engine"]["pivot"], "asset": asset.name, "projectVersion": version,
    });
    if let Some(a) = alb {
        meta["albedo"] = json!(a);
    }
    if let Some(n) = nm {
        meta["normal"] = json!(n);
        meta["normalSpace"] = json!("x right · y up · z out of screen (OpenGL · Godot convention)");
    }
    std::fs::write(dir.join(format!("{name}.json")), format!("{}\n", serde_json::to_string_pretty(&meta).unwrap())).map_err(|e| e.to_string())?;
    Ok(meta)
}
