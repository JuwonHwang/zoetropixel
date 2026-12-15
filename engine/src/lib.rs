//! ZoetroPixel engine: implicit-surface modeling, animation and pixel-art rendering with aligned channels.
pub mod anim;
pub mod cli;
pub mod color;
pub mod diagnose;
pub mod export;
pub mod folder;
pub mod game_export;
pub mod math;
pub mod preview;
pub mod project;
pub mod relight;
pub mod render;
pub mod sdf;
pub mod sheet;
pub mod spec;


use rayon::prelude::*;
use render::{Ctx, Layers, Stable};
use spec::{Asset, Style};

pub fn load_asset(json: &str) -> Result<Asset, String> {
    serde_json::from_str(json).map_err(|e| format!("asset: {e}"))
}

/// Rest pose, one frame.
pub fn render_still(asset: &Asset, style: &Style) -> Result<Layers, String> {
    let ctx = Ctx::new(asset, style)?;
    let fr = anim::rest_frame(asset, style.res as f32)?;
    Ok(render::render(&ctx, asset, &fr, None))
}

pub struct ClipOut {
    pub frames: Vec<Layers>,
    /// Frames identical to their predecessor (holds, hit stops).
    pub held: Vec<bool>,
    pub fps: f32,
}

/// Every 1/60 s frame of a clip. Frames are rendered in order because band stabilization reads the previous frame;
/// for a loop the last frame is rendered first so the seam is stabilized too.
pub fn render_clip(asset: &Asset, clip: &str, style: &Style) -> Result<ClipOut, String> {
    let c = asset.clips.get(clip).ok_or(format!("clip {clip} does not exist"))?;
    let ctx = Ctx::new(asset, style)?;
    let player = anim::Player::new(asset, c, style.res as f32)?;
    let frames = player.bake();
    let mut out: Vec<Layers> = Vec::with_capacity(frames.len());
    if style.stable {
        let mut st = Stable::default();
        if c.looped {
            // the frame before the first one of a loop is its last one
            if let Some(f) = frames.last() {
                render::render(&ctx, asset, f, Some(&mut st));
            }
        }
        for (i, f) in frames.iter().enumerate() {
            if f.held && i > 0 && f.shake == frames[i - 1].shake && f.flash == frames[i - 1].flash && f.extras.is_empty() && frames[i - 1].extras.is_empty() {
                out.push(out[i - 1].clone());
            } else {
                out.push(render::render(&ctx, asset, f, Some(&mut st)));
            }
        }
    } else {
        out = frames.par_iter().map(|f| render::render(&ctx, asset, f, None)).collect();
    }
    let held = (0..out.len()).map(|i| i > 0 && out[i].baked == out[i - 1].baked).collect();
    Ok(ClipOut { frames: out, held, fps: anim::FPS })
}
