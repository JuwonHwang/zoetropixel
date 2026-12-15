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
/// Output frames of one clip in one direction. The board's frame count setting has the same limit (timing.js);
/// a longer clip keeps its length and each frame stays on screen longer.
pub const CLIP_FRAMES_MAX: usize = 64;
pub const DIRS: [&str; 8] = ["s", "sw", "w", "nw", "n", "ne", "e", "se"];

/// A clip as it is in a sheet: the same in every direction.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ClipOut {
    pub name: String,
    /// Output frames per direction.
    pub frames: usize,
    /// Frames per second as played: frames / length. Equal to the requested fps unless the frame limit applied
    /// or the length is not a whole number of frames.
    pub fps: f32,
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
/// N is at most CLIP_FRAMES_MAX.
pub fn sample(total: usize, fps: u32, looped: bool) -> Vec<usize> {
    let total = total.max(1);
    let n = ((total as f64 / anim::FPS as f64 * fps.clamp(1, 60) as f64).round() as usize).clamp(1, total.min(CLIP_FRAMES_MAX));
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
    clip_render_fx(asset, clip, style, fps, &crate::fx::Lib::new())
}
/// The same, with the FX assets the clip places.
pub fn clip_render_fx(model: &Asset, clip: &str, style: &Style, fps: u32, lib: &crate::fx::Lib) -> Result<(Vec<Layers>, usize), String> {
    let c = model.clips.get(clip).ok_or(format!("clip {clip} does not exist"))?;
    let (asset, baked) = crate::fx::prepare(model, c, style.res as f32, lib)?;
    let asset = asset.as_ref();
    let ctx = Ctx::new(asset, style)?;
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

pub struct FxLayers {
    pub fx: Vec<u8>,
    pub fx_back: Vec<u8>,
}

pub struct Sheet {
    pub w: usize,
    pub h: usize,
    pub frames: usize,
    pub cols: usize,
    /// PNG files of the three channels, same layout. `baked` holds body and FX together.
    pub baked: Vec<u8>,
    pub albedo: Vec<u8>,
    pub normal: Vec<u8>,
    /// When some frame has FX (trails, particles, placed FX assets): the FX in front of and behind the body, same
    /// layout (render::Layers); `albedo` and `normal` are the body's. None when no frame has FX.
    pub layers: Option<FxLayers>,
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
    render_fx(asset, &crate::fx::Lib::new(), s, cancelled)
}
/// The same, with the FX assets the clips place.
pub fn render_fx(asset: &Asset, lib: &crate::fx::Lib, s: &RenderSettings, cancelled: &(dyn Fn() -> bool + Sync)) -> Result<Sheet, String> {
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
                Some(ci) => clip_render_fx(asset, &s.clips[ci].id, &st, s.clips[ci].out_fps(), lib),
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
                let looped = asset.clips[&c.id].looped;
                let fps = ((n * anim::FPS as usize) as f32 / total.max(1) as f32 * 1000.0).round() / 1000.0;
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
    let png = |f: fn(&Layers) -> &[u8]| crate::export::png_bytes(sw, sh, &pack(&all.iter().map(f).collect::<Vec<_>>(), res, res, cols));
    // a frame without FX has no FX layers: it adds empty cells to them
    let blank = vec![0u8; res * res * 4];
    let fx_png = |f: fn(&Layers) -> &[u8]| crate::export::png_bytes(sw, sh, &pack(&all.iter().map(|l| if l.has_fx() { f(l) } else { blank.as_slice() }).collect::<Vec<_>>(), res, res, cols));
    let layers = all.iter().any(Layers::has_fx).then(|| FxLayers { fx: fx_png(|l| &l.fx_front), fx_back: fx_png(|l| &l.fx_back) });
    // where the origin lies in every frame at the sheet's view angle (pixels from the top-left), and the model
    // units one frame side spans
    let st = Style::layered(asset, &s.style_for(0.0));
    let at = asset.view.at(st.elev, st.projection == "oblique");
    // rounded as f64, so the JSON says 27.09 and not the f32 value 27.0900001
    let pivot = [((at[0] * res as f32) as f64 * 100.0).round() / 100.0, ((at[1] * res as f32) as f64 * 100.0).round() / 100.0];
    let meta = json!({
        "w": res, "h": res, "frames": all.len(), "cols": cols, "tags": tags, "ms": ms, "fx": layers.is_some(),
        "engine": { "fps": anim::FPS, "elev": s.elev, "pivot": pivot, "span": asset.view.size, "clips": clips, "angles": s.angles },
    });
    Ok(Sheet { w: res, h: res, frames: all.len(), cols, baked: png(|l| &l.baked), albedo: png(|l| &l.albedo), normal: png(|l| &l.normal), layers, meta, clips })
}
