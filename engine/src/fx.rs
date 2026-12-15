// FX assets placed in model clips (spec::FxUse). For drawing, the model and the FX assets one of its clips places are
// put together into one asset: the model first, then per placement the FX asset's bones, shapes, groups and
// materials under "fx<i>/". Each frame of the model clip gets the placed FX's bone matrices (off while the FX does
// not play) and its trails and particles. The FX shapes and all trails and particles are drawn in the FX pass
// (render::Pass), so they end up in the FX layers.
use crate::anim::{Frame, Place, Player, FPS};
use crate::math::*;
use crate::spec::{Asset, Bone, Clip};
use std::borrow::Cow;
use std::collections::BTreeMap;

/// FX assets by the name clips use them by (their path in the project).
pub type Lib = BTreeMap<String, Asset>;

/// Placements per clip. More would overflow the group numbers effects are drawn with.
pub const MAX_USES: usize = 16;

/// The put-together asset of one clip. Shapes from `asset.fx_from` on are FX shapes.
pub struct Assembly {
    pub asset: Asset,
    placed: Vec<Placed>,
    /// Placements left out: the FX asset was not given, or its clip or the host bone does not exist.
    pub missing: Vec<String>,
}
struct Placed {
    /// Index of the placement in the clip's `fx`.
    i: usize,
    fx: Asset,
    clip: String,
    host: Option<usize>,
    /// Index of the FX asset's first bone in the put-together asset.
    bone0: usize,
}

/// Whether a name in a put-together asset is a placed FX asset's ("fx<i>/...").
pub fn placed_name(n: &str) -> bool {
    n.strip_prefix("fx").and_then(|r| r.split_once('/')).is_some_and(|(i, _)| !i.is_empty() && i.bytes().all(|b| b.is_ascii_digit()))
}

/// Why placement `u` of a model clip cannot be drawn, or the FX asset's clip it plays.
pub fn resolve<'l>(model: &Asset, clip_fx: &crate::spec::FxUse, lib: &'l Lib) -> Result<(&'l Asset, String), String> {
    let fx = lib.get(&clip_fx.asset).ok_or(format!("FX asset {} is not in the project", clip_fx.asset))?;
    if fx.kind != "fx" {
        return Err(format!("{} is not an FX asset (kind \"fx\")", clip_fx.asset));
    }
    let name = match &clip_fx.clip {
        Some(c) => c.clone(),
        None => fx.clips.keys().next().cloned().ok_or(format!("FX asset {} has no clip", clip_fx.asset))?,
    };
    let c = fx.clips.get(&name).ok_or(format!("FX asset {} has no clip {name}", clip_fx.asset))?;
    if !c.fx.is_empty() {
        return Err(format!("FX asset {} places FX itself; an FX asset cannot", clip_fx.asset));
    }
    if let Some(b) = &clip_fx.bone {
        if !model.bones.iter().any(|x| &x.name == b) {
            return Err(format!("bone {b} does not exist"));
        }
    }
    Ok((fx, name))
}

/// The FX assets a model's clips place, read with `read` (a `use` name → the document's text, None = not there).
/// Documents that do not parse are left out, as if they were not there, with the error in the returned list.
pub fn load_lib(model: &Asset, read: impl Fn(&str) -> Option<String>) -> (Lib, Vec<String>) {
    let (mut lib, mut errors) = (Lib::new(), Vec::new());
    for u in model.clips.values().flat_map(|c| &c.fx) {
        if lib.contains_key(&u.asset) {
            continue;
        }
        if let Some(text) = read(&u.asset) {
            match crate::load_asset(&text) {
                Ok(a) => {
                    lib.insert(u.asset.clone(), a);
                }
                Err(e) => errors.push(format!("FX asset {}: {e}", u.asset)),
            }
        }
    }
    (lib, errors)
}

/// The asset to draw and the 60 fps frames of a model clip: with no placed FX the model and its own frames, else the
/// put-together asset (placements that cannot be drawn are left out; `check` names them).
pub fn prepare<'a>(model: &'a Asset, clip: &Clip, res: f32, lib: &Lib) -> Result<(Cow<'a, Asset>, Vec<Frame>), String> {
    if clip.fx.is_empty() {
        return Ok((Cow::Borrowed(model), Player::new(model, clip, res)?.bake()));
    }
    let a = assemble(model, clip, lib);
    let frames = a.frames(model, clip, res)?;
    Ok((Cow::Owned(a.asset), frames))
}

/// Problems with the FX placements of every clip of a model, one message each.
pub fn check(model: &Asset, lib: &Lib) -> Vec<String> {
    let mut out = Vec::new();
    for (name, c) in &model.clips {
        if model.kind == "fx" && !c.fx.is_empty() {
            out.push(format!("clip {name}: an FX asset cannot place FX"));
            continue;
        }
        out.extend(assemble(model, c, lib).missing.into_iter().map(|m| format!("clip {name}: {m}")));
    }
    out
}

pub fn assemble(model: &Asset, clip: &Clip, lib: &Lib) -> Assembly {
    let mut asset = model.clone();
    let (mut placed, mut missing) = (Vec::new(), Vec::new());
    let clash = model.bones.iter().map(|b| &b.name).chain(model.materials.keys()).chain(model.groups.keys()).find(|n| placed_name(n));
    if let Some(n) = clash {
        missing.push(format!("the model's name {n} has the form placed FX are named by (fx<number>/...); rename it to place FX"));
    }
    for (i, u) in clip.fx.iter().enumerate().take(if clash.is_some() { 0 } else { MAX_USES }) {
        let (fx, name) = match resolve(model, u, lib) {
            Ok(x) => x,
            Err(e) => {
                missing.push(format!("fx {i} ({}): {e}", u.asset));
                continue;
            }
        };
        let p = format!("fx{i}/");
        let bone0 = asset.bones.len();
        for b in &fx.bones {
            asset.bones.push(Bone { name: format!("{p}{}", b.name), parent: b.parent.as_ref().map(|x| format!("{p}{x}")), ..b.clone() });
        }
        for (k, m) in &fx.materials {
            asset.materials.insert(format!("{p}{k}"), m.clone());
        }
        for (k, g) in &fx.groups {
            asset.groups.insert(format!("{p}{k}"), g.clone());
        }
        for s in &fx.shapes {
            let mut s = s.clone();
            s.bone = format!("{p}{}", s.bone);
            s.group = format!("{p}{}", s.group);
            s.part = s.part.map(|x| format!("{p}{x}"));
            s.material = format!("{p}{}", s.material);
            if let Some(r) = s.region.as_mut() {
                r.material = format!("{p}{}", r.material);
            }
            asset.shapes.push(s);
        }
        placed.push(Placed { i, fx: fx.clone(), clip: name, host: u.bone.as_ref().and_then(|b| model.bones.iter().position(|x| &x.name == b)), bone0 });
    }
    if clip.fx.len() > MAX_USES {
        missing.push(format!("only the first {MAX_USES} FX placements of a clip are drawn"));
    }
    asset.fx_from = (!placed.is_empty()).then_some(model.shapes.len());
    Assembly { asset, placed, missing }
}

impl Assembly {
    /// The model clip's frames (60 per second) with the placed FX.
    pub fn frames(&self, model: &Asset, clip: &Clip, res: f32) -> Result<Vec<Frame>, String> {
        let player = Player::new(model, clip, res)?;
        let mut frames = player.bake();
        if self.placed.is_empty() {
            return Ok(frames);
        }
        let fxp = self.placed.iter().map(|p| Player::new(&p.fx, &p.fx.clips[&p.clip], res)).collect::<Result<Vec<_>, _>>()?;
        let n = self.asset.bones.len();
        for (f, fr) in frames.iter_mut().enumerate() {
            let real = f as f32 / FPS;
            fr.off = vec![false; n];
            fr.mats.resize(n, Aff::ID);
            for (p, pl) in self.placed.iter().zip(&fxp) {
                let u = &clip.fx[p.i];
                let local = Aff { r: M3::euler(u.rot).mul(M3::scale(v3(u.scale, u.scale, u.scale))), t: V3::from(u.pos) };
                let tau = real - u.t;
                let len = pl.frame_count() as f32 / FPS;
                let nb = p.fx.bones.len();
                if (0.0..len).contains(&tau) {
                    // the FX shapes follow the host bone as it is in this frame
                    let host = p.host.map(|b| fr.mats[b]).unwrap_or(Aff::ID).mul(local);
                    let m = pl.pose(tau);
                    for k in 0..nb {
                        fr.mats[p.bone0 + k] = host.mul(m[k]);
                    }
                    fr.fx = true;
                } else {
                    fr.off[p.bone0..p.bone0 + nb].iter_mut().for_each(|o| *o = true);
                }
                if tau >= 0.0 {
                    let (hb, start) = (p.host, u.t);
                    let player = &player;
                    let place = Place {
                        at: Box::new(move |t: f32| hb.map(|b| player.pose(start + t)[b]).unwrap_or(Aff::ID).mul(local)),
                        prefix: format!("fx{}/", p.i),
                        groups: 3000 + 2000 * p.i as u32,
                        seed: u.seed,
                    };
                    pl.effects(tau, tau, Some(&place), &mut fr.extras);
                }
            }
        }
        Ok(frames)
    }
}
