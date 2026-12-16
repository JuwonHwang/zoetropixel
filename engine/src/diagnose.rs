// Findings about an asset as it will be drawn with a project's sheet settings: figure size and frame edges in
// every direction, and per clip the loop seam, contact with the ground, joints and frame edges.
// Errors stop a stage; warnings go back to the agent and are kept with the section.
use crate::math::V3;
use crate::project::RenderSettings;
use crate::render::Layers;
use crate::spec::{Asset, Style};
use crate::{anim, sheet};
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Diag {
    /// "error" | "warning"
    pub level: String,
    pub code: String,
    /// "model" | "clip:<name>" | "" (the job)
    pub section: String,
    pub message: String,
    /// The values in the message, for showing it in another language (the app's finding templates by code).
    #[serde(default, skip_serializing_if = "serde_json::Value::is_null")]
    pub args: serde_json::Value,
}
impl Diag {
    pub fn error(code: &str, section: &str, message: String) -> Diag {
        Diag { level: "error".into(), code: code.into(), section: section.into(), message, args: serde_json::Value::Null }
    }
    pub fn warning(code: &str, section: &str, message: String) -> Diag {
        Diag { level: "warning".into(), code: code.into(), section: section.into(), message, args: serde_json::Value::Null }
    }
    pub fn with(mut self, args: serde_json::Value) -> Diag {
        self.args = args;
        self
    }
    pub fn is_error(&self) -> bool {
        self.level == "error"
    }
}

fn solid(l: &Layers, x: usize, y: usize) -> bool {
    l.baked[(y * l.w + x) * 4 + 3] != 0
}
/// Sides of the frame the sprite touches: anything there is cut off.
fn edges(l: &Layers) -> Vec<&'static str> {
    let mut out = Vec::new();
    if (0..l.w).any(|x| solid(l, x, 0)) {
        out.push("top");
    }
    if (0..l.w).any(|x| solid(l, x, l.h - 1)) {
        out.push("bottom");
    }
    if (0..l.h).any(|y| solid(l, 0, y)) {
        out.push("left");
    }
    if (0..l.h).any(|y| solid(l, l.w - 1, y)) {
        out.push("right");
    }
    out
}
/// Bounding rows of the solid pixels: (top, bottom), or None for an empty frame.
fn rows(l: &Layers) -> Option<(usize, usize)> {
    let top = (0..l.h).find(|&y| (0..l.w).any(|x| solid(l, x, y)))?;
    let bottom = (0..l.h).rev().find(|&y| (0..l.w).any(|x| solid(l, x, y)))?;
    Some((top, bottom))
}
fn diff(a: &Layers, b: &Layers) -> usize {
    a.baked.chunks(4).zip(b.baked.chunks(4)).filter(|(p, q)| p != q).count()
}

// A broad torso and a pelvis separated by a nearly empty scanline can look disconnected.
// Limit this heuristic to a front-facing, named humanoid rig and its central trunk.
fn check_trunk(asset: &Asset, style: &Style, l: &Layers, out: &mut Vec<Diag>) {
    let joint = |name: &str| asset.bones.iter().find(|b| b.name.eq_ignore_ascii_case(name)).map(|b| b.pos);
    let (Some(hips), Some(chest), Some(head)) = (joint("hips"), joint("chest"), joint("head")) else { return };
    if !(hips[1] < chest[1] && chest[1] < head[1]) || style.elev.abs() > 45.0 { return; }
    let oblique = style.projection == "oblique";
    let pivot = if style.pivot_fixed { asset.view.pivot } else { asset.view.at(style.elev, oblique) };
    let px = l.h as f32 / asset.view.size;
    let (sin, cos) = style.elev.to_radians().sin_cos();
    let row = |p: [f32; 3]| pivot[1] * l.h as f32 - px * (p[1] * if oblique { 1.0 } else { cos } - p[2] * sin);
    let (top, bottom) = (row(head), row(hips));
    if bottom - top < 6.0 { return; }
    let radius = ((bottom - top) * 0.3).ceil() as i32;
    let mut widths = Vec::new();
    for y in (top.ceil() as i32).max(0)..(bottom.floor() as i32).min(l.h as i32) {
        let t = (y as f32 - top) / (bottom - top);
        let x = (pivot[0] * l.w as f32 + px * (head[0] + t * (hips[0] - head[0]))).round() as i32;
        let width = ((x - radius).max(0)..(x + radius).min(l.w as i32)).filter(|&i| solid(l, i as usize, y as usize)).count();
        widths.push((y, width));
    }
    if let Some(gap) = widths.windows(3).find(|w| w[1].1 * 3 < w[0].1.min(w[2].1)) {
        let y = gap[1].0 + 1;
        out.push(Diag::warning("model.trunk_gap", "model",
            format!("The torso narrows abruptly at row {y} from the top. Inspect the joins between body and clothing profiles."))
            .with(json!({ "row": y })));
    }
}

/// Model findings: the rest pose in every requested direction.
fn model(asset: &Asset, s: &RenderSettings, out: &mut Vec<Diag>) {
    let res = s.height as usize;
    let mut cut: Vec<String> = Vec::new();
    let mut tallest = 0usize;
    let mut empty = Vec::new();
    let mut cut_at: Vec<serde_json::Value> = Vec::new();
    for &a in &s.angles {
        let st = Style::layered(asset, &s.style_for(a));
        let Ok(l) = crate::render_still(asset, &st) else { continue };
        // Only judge frontal placement here. A profile is expected to hide the far eye.
        if a.rem_euclid(360.0) == 0.0 {
            check_trunk(asset, &st, &l, out);
            // A symmetric pair on the same bone is likely the eyes. A dot can be intentional.
            let dots: Vec<_> = l.mask_pixels.keys().map(|&i| &asset.shapes[i]).filter(|s| {
                s.part.as_ref().unwrap_or(&s.group) == "face" && s.landmark == Some([1, 1])
            }).collect();
            if l.face_span >= 6 && dots.iter().any(|a| a.pos[0] < 0.0 && dots.iter().any(|b|
                b.pos[0] > 0.0 && a.bone == b.bone && a.material == b.material && a.pos[1] == b.pos[1]
            )) {
                out.push(Diag::warning("model.eye_detail", "model",
                    format!("A {}px face uses single-dot eyes. Try a two-tone 2x2 mask, keeping a gap between eyes.", l.face_span))
                    .with(json!({ "width": l.face_span })));
            }
            let hidden: Vec<_> = l.mask_pixels.iter().filter_map(|(&i, &count)| (count == 0).then_some(i + 1)).collect();
            if !hidden.is_empty() {
                out.push(Diag::warning("model.mask_hidden", "model",
                    format!("Frontal pixel masks on shapes {hidden:?} are fully hidden at {res}px. Check the anchor, hair and surface part."))
                    .with(json!({ "shapes": hidden, "res": res })));
            }
            if l.mask_overlap {
                out.push(Diag::warning("model.mask_overlap", "model",
                    format!("Frontal pixel masks overlap at {res}px. Check spacing and the active size ranges."))
                    .with(json!({ "res": res })));
            }
        }
        match rows(&l) {
            Some((t, b)) => tallest = tallest.max(b - t + 1),
            None => empty.push(format!("{a}°")),
        }
        let e = edges(&l);
        if !e.is_empty() {
            cut.push(format!("{a}° ({})", e.join(", ")));
            cut_at.push(json!({ "angle": a, "sides": e }));
        }
    }
    if !empty.is_empty() {
        out.push(Diag::error("model.empty", "model", format!("nothing is drawn in the frame at {}: the shapes are outside the view box or too small", empty.join(", "))).with(json!({ "at": empty })));
        return;
    }
    if !cut.is_empty() {
        out.push(Diag::warning("model.cut", "model", format!("the rest pose reaches the edge of the {res}×{res} px frame and is cut off at {}. Make view.size larger or move view.pivot.", cut.join("; "))).with(json!({ "res": res, "at": cut_at })));
    }
    if tallest * 100 < res * 45 {
        out.push(Diag::warning("model.small", "model", format!("the figure is at most {tallest} px tall in the {res} px frame. Make view.size smaller so it fills more of the frame (the clips still need room).")).with(json!({ "tallest": tallest, "res": res })));
    }
    axis(asset, res, out);
    // the ground point: seen from the side, the lowest pixel of the rest pose sits on the pivot row
    let side = Style::layered(asset, &s.side_style());
    if let Ok(l) = crate::render_still(asset, &side) {
        if let Some((_, low)) = rows(&l) {
            let ground = (asset.view.pivot[1] * res as f32).round() as i32;
            let gap = ground - 1 - low as i32;
            let tol = (res as i32 / 20).max(2);
            if gap > tol {
                out.push(Diag::warning("model.ground", "model", format!("seen from the side, the rest pose ends {gap} px above the ground line (y = 0). The lowest point of the model should be at y = 0.")).with(json!({ "px": gap, "side": "above" })));
            } else if -gap > tol {
                out.push(Diag::warning("model.ground", "model", format!("seen from the side, the rest pose reaches {} px below the ground line (y = 0).", -gap)).with(json!({ "px": -gap, "side": "below" })));
            }
        }
    }
}

/// The turning axis: the camera turns about the vertical axis through the origin, which every view draws at
/// view.pivot x. Away from the frame's middle by more than a pixel, the figure sits to one side in every direction.
fn axis(asset: &Asset, res: usize, out: &mut Vec<Diag>) {
    let dx = (asset.view.pivot[0] - 0.5) * res as f32;
    if dx.abs() > 1.0 {
        out.push(Diag::warning("model.axis", "model", format!("view.pivot x is {:.2}: the camera turns about the vertical axis through the origin, and that axis is {:.0} px {} of the frame's middle, so the figure sits to one side in every direction. Set view.pivot x to 0.5 and build the body around x = 0, z = 0.", asset.view.pivot[0], dx.abs(), if dx < 0.0 { "left" } else { "right" })).with(json!({ "x": format!("{:.2}", asset.view.pivot[0]), "px": dx.abs().round(), "side": if dx < 0.0 { "left" } else { "right" } })));
    }
}

/// Share of the frame side the figure's root bone may shift inside a clip without a planted limb.
pub const MOVE_TOL: f32 = 0.04;

impl RenderSettings {
    /// Side view used for ground checks: camera level with the ground, model facing screen left.
    pub fn side_style(&self) -> serde_json::Value {
        let mut v = self.style_for(90.0);
        v["elev"] = json!(0.0);
        v
    }
}

fn clip(asset: &Asset, s: &RenderSettings, name: &str, out: &mut Vec<Diag>) {
    let sec = format!("clip:{name}");
    let Some(c) = asset.clips.get(name) else { return };
    let res = s.height as usize;
    let fps = s.clips.iter().find(|x| x.id == name).map(|x| x.out_fps()).unwrap_or(crate::project::DEFAULT_FPS);
    // frame edges, in every direction
    let mut cut: Vec<String> = Vec::new();
    let mut cut_at: Vec<serde_json::Value> = Vec::new();
    let mut first: Option<Vec<Layers>> = None;
    for &a in &s.angles {
        let st = Style::layered(asset, &s.style_for(a));
        let Ok(fr) = sheet::clip_frames(asset, name, &st, fps) else { continue };
        // Only a one-frame dropout between two visible samples. Turning away is not flicker.
        if fr.len() >= 3 {
            let n = fr.len();
            let lost: Vec<_> = (0..n).filter(|&i| {
                if !c.looped && (i == 0 || i + 1 == n) { return false; }
                let visible = |j: usize, shape: &usize| fr[j].mask_pixels.get(shape).is_some_and(|&v| v > 0);
                fr[i].mask_pixels.iter().any(|(shape, &v)| v == 0 && visible((i + n - 1) % n, shape) && visible((i + 1) % n, shape))
            }).map(|i| i + 1).collect();
            if !lost.is_empty() {
                let frames = ranges(&lost);
                out.push(Diag::warning("clip.mask_flicker", &sec,
                    format!("A pixel mask disappears for one frame at {a} degrees, frames {frames}. Inspect the strip for flicker."))
                    .with(json!({ "angle": a, "frames": frames })));
            }
        }
        let hit: Vec<usize> = fr.iter().enumerate().filter(|(_, l)| !edges(l).is_empty()).map(|(i, _)| i + 1).collect();
        if !hit.is_empty() {
            let sides: std::collections::BTreeSet<&str> = fr.iter().flat_map(|l| edges(l)).collect();
            cut.push(format!("{a}°: frames {} ({})", ranges(&hit), sides.iter().copied().collect::<Vec<_>>().join(", ")));
            cut_at.push(json!({ "angle": a, "frames": ranges(&hit), "sides": sides }));
        }
        if first.is_none() {
            first = Some(fr);
        }
    }
    if !cut.is_empty() {
        out.push(Diag::warning("clip.cut", &sec, format!("clip {name}: the motion reaches the edge of the {res}×{res} px frame and is cut off there. {}. Keep the motion inside the frame (less travel, or a larger view.size).", cut.join("; "))).with(json!({ "clip": name, "res": res, "at": cut_at })));
    }
    // loop seam: the step from the last frame back to the first is no larger than the steps inside the clip
    if let Some(fr) = first.filter(|f| c.looped && f.len() >= 3) {
        let inner = (1..fr.len()).map(|i| diff(&fr[i - 1], &fr[i])).max().unwrap_or(0);
        let seam = diff(&fr[fr.len() - 1], &fr[0]);
        if seam > inner * 5 / 2 + res * res / 50 {
            out.push(Diag::warning("clip.seam", &sec, format!("clip {name}: {seam} px change between the last frame and the first, against at most {inner} px between other neighboring frames. The loop does not close: the pose at the end must lead into the pose at 0 s.")).with(json!({ "clip": name, "seam": seam, "inner": inner })));
        }
    }
    // ground: side view at the output frames
    let side = Style::layered(asset, &s.side_style());
    if let Ok(fr) = sheet::clip_frames(asset, name, &side, fps) {
        let ground = (asset.view.pivot[1] * res as f32).round() as i32;
        let tol = (res as i32 / 20).max(2);
        let gaps: Vec<i32> = fr.iter().filter_map(|l| rows(l).map(|(_, low)| ground - 1 - low as i32)).collect();
        if let (Some(&min), Some(&max)) = (gaps.iter().min(), gaps.iter().max()) {
            if -min > tol {
                let at: Vec<usize> = gaps.iter().enumerate().filter(|(_, g)| -**g > tol).map(|(i, _)| i + 1).collect();
                out.push(Diag::warning("clip.sink", &sec, format!("clip {name}: seen from the side, the figure goes up to {} px below the ground line in frames {}.", -min, ranges(&at))).with(json!({ "clip": name, "px": -min, "frames": ranges(&at) })));
            }
            if min > tol {
                out.push(Diag::warning("clip.float", &sec, format!("clip {name}: seen from the side, the figure never comes closer than {min} px to the ground line (highest: {max} px above it). Unless it is meant to hover, some frame should touch the ground.")).with(json!({ "clip": name, "min": min, "max": max })));
            }
        }
    }
    // joints: bones moved off their joint, extreme stretch, IK targets out of reach
    if let Ok(p) = anim::Player::new(asset, c, res as f32) {
        let rig = &p.rig;
        let limit = asset.view.size * 0.12;
        let mut off: std::collections::BTreeMap<&str, f32> = Default::default();
        let steps = ((c.duration * fps as f32).round() as usize).max(1);
        for i in 0..steps {
            let mats = p.pose(c.duration * i as f32 / steps as f32);
            for (b, bone) in asset.bones.iter().enumerate() {
                let Some(par) = rig.parent[b] else { continue };
                let d = (mats[b].apply(rig.joint[b]) - mats[par].apply(rig.joint[b])).len();
                if d > limit {
                    let e = off.entry(bone.name.as_str()).or_insert(0.0);
                    *e = e.max(d);
                }
            }
        }
        // in place: a sprite frame holds the pose only, and the game moves the sprite. The root bone that carries
        // the figure stays where it is, apart from the small shifts of a pose (a bob, a shake, a lean). A larger
        // shift passes only while a limb stays planted: an IK target that has not moved since its first key and
        // that the limb reaches (a lunge over planted feet is a pose; a body that leaves its feet behind travels)
        let tol = asset.view.size * MOVE_TOL;
        let main = (0..asset.bones.len()).filter(|&b| rig.parent[b].is_none()).max_by_key(|&b| (rig.subtree[b].len(), std::cmp::Reverse(b)));
        if let Some(main) = main {
            let mut first: std::collections::BTreeMap<&str, V3> = Default::default();
            for k in &c.keys {
                for (chain, t) in &k.ik {
                    first.entry(chain.as_str()).or_insert(V3::from(t.pos));
                }
            }
            let mut times: Vec<f32> = (0..=steps).map(|i| c.duration * i as f32 / steps as f32).collect();
            times.extend(c.keys.iter().map(|k| k.t));
            let mut worst: Option<(f32, f32)> = None;
            for t in times {
                let mats = p.pose(t);
                let d = (mats[main].apply(rig.joint[main]) - rig.joint[main]).len();
                if d <= tol {
                    continue;
                }
                // planted limbs: judged at the key at or before this time
                let key = c.keys.iter().filter(|k| k.t <= t + 1e-4).last();
                let planted = key.map_or(false, |k| {
                    k.ik.iter().any(|(chain, target)| {
                        let Some(ch) = asset.ik.iter().find(|x| &x.name == chain) else { return false };
                        let (Some(&u), Some(&l)) = (rig.index.get(&ch.upper), rig.index.get(&ch.lower)) else { return false };
                        let still = first.get(chain.as_str()).map_or(false, |f| (V3::from(target.pos) - *f).len() <= tol);
                        let reach = (rig.joint[l] - rig.joint[u]).len() + (rig.tip[l] - rig.joint[l]).len();
                        let from = match rig.parent[u] {
                            Some(par) => mats[par].apply(rig.joint[u]),
                            None => rig.joint[u],
                        };
                        target.w >= 0.5 && still && (V3::from(target.pos) - from).len() <= reach * 1.04
                    })
                });
                if !planted && worst.map_or(true, |(w, _)| d > w) {
                    worst = Some((d, t));
                }
            }
            if let Some((d, t)) = worst {
                let px = asset.view.size / res as f32;
                out.push(Diag::error("clip.move", &sec, format!("clip {name}: the figure travels: bone {} is {d:.2} units ({:.0} px) from its place at {t:.2} s, more than the {tol:.2} units ({:.0}% of the frame) a pose may shift it. A clip stays in place: the game moves the sprite, also for a jump, a dash or a walk. Take the travel out of the `pos` of that bone and show the motion by the pose alone (crouch, stretch, tucked or reaching limbs, squash on landing).", asset.bones[main].name, d / px, MOVE_TOL * 100.0)).with(json!({ "clip": name, "bone": asset.bones[main].name, "d": format!("{d:.2}"), "px": (d / px).round(), "t": format!("{t:.2}"), "tol": format!("{tol:.2}"), "pct": (MOVE_TOL * 100.0).round() })));
            }
        }
        if !off.is_empty() {
            out.push(Diag::warning("clip.joint", &sec, format!("clip {name}: these bones are moved away from their joint (units): {}. Move a limb with rotations; a `pos` on a child bone pulls it off the body.", off.iter().map(|(b, d)| format!("{b} {d:.2}")).collect::<Vec<_>>().join(", "))).with(json!({ "clip": name, "bones": off.iter().map(|(b, d)| format!("{b} {d:.2}")).collect::<Vec<_>>().join(", ") })));
        }
        for k in &c.keys {
            for (b, pose) in &k.pose {
                if let Some(sv) = pose.stretch {
                    if !(0.3..=3.0).contains(&sv) {
                        out.push(Diag::warning("clip.stretch", &sec, format!("clip {name}: bone {b} has stretch {sv} at {} s (outside 0.3 to 3).", k.t)).with(json!({ "clip": name, "bone": b, "stretch": sv, "t": k.t })));
                    }
                }
            }
            for (chain, target) in &k.ik {
                let Some(ch) = asset.ik.iter().find(|x| &x.name == chain) else { continue };
                let (Some(&u), Some(&l)) = (rig.index.get(&ch.upper), rig.index.get(&ch.lower)) else { continue };
                if target.w < 0.5 {
                    continue;
                }
                let reach = (rig.joint[l] - rig.joint[u]).len() + (rig.tip[l] - rig.joint[l]).len();
                let mats = p.pose(k.t);
                // where the upper joint is at this key (its parent carries it)
                let root = match rig.parent[u] {
                    Some(par) => mats[par].apply(rig.joint[u]),
                    None => rig.joint[u],
                };
                let d = (V3::from(target.pos) - root).len();
                if d > reach * 1.04 {
                    out.push(Diag::warning("clip.reach", &sec, format!("clip {name}: IK target of {chain} at {} s is {d:.2} units from the joint but the chain is {reach:.2} long: the limb is fully straight and does not reach.", k.t)).with(json!({ "clip": name, "chain": chain, "t": k.t, "d": format!("{d:.2}"), "reach": format!("{reach:.2}") })));
                }
            }
        }
    }
}

/// "1-3, 7" from a sorted list of numbers.
fn ranges(v: &[usize]) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i < v.len() {
        let mut j = i;
        while j + 1 < v.len() && v[j + 1] == v[j] + 1 {
            j += 1;
        }
        out.push(if j > i { format!("{}-{}", v[i], v[j]) } else { v[i].to_string() });
        i = j + 1;
    }
    out.join(", ")
}

/// Findings for the model (when `with_model`) and the named clips.
pub fn run(asset: &Asset, s: &RenderSettings, with_model: bool, clips: &[String]) -> Vec<Diag> {
    let mut out = Vec::new();
    if with_model {
        model(asset, s, &mut out);
    }
    for c in clips {
        clip(asset, s, c, &mut out);
    }
    out
}
