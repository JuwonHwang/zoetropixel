// Animation: sparse keyframes with easing, time remap (hit stop, frame holds), two-bone IK, spring bones,
// squash and stretch, smear ghosts, weapon trails and deterministic particles. Output is one Frame per 1/60 s.
use crate::math::*;
use crate::spec::*;
use std::collections::HashMap;

pub const FPS: f32 = 60.0;

pub fn ease(kind: &str, u: f32) -> f32 {
    let u = u.clamp(0.0, 1.0);
    match kind {
        "linear" => u,
        "hold" => {
            if u >= 1.0 {
                1.0
            } else {
                0.0
            }
        }
        "in" => u * u,
        "out" => 1.0 - (1.0 - u) * (1.0 - u),
        "in3" => u * u * u,
        "out3" => 1.0 - (1.0 - u).powi(3),
        "inout3" => {
            if u < 0.5 {
                4.0 * u * u * u
            } else {
                1.0 - (-2.0 * u + 2.0).powi(3) / 2.0
            }
        }
        "in5" => u.powi(5),
        "out5" => 1.0 - (1.0 - u).powi(5),
        // overshoots the target, then settles
        "back" => {
            let (c1, c3) = (1.70158, 2.70158);
            1.0 + c3 * (u - 1.0).powi(3) + c1 * (u - 1.0).powi(2)
        }
        // pulls back before leaving
        "backin" => {
            let (c1, c3) = (1.70158, 2.70158);
            c3 * u * u * u - c1 * u * u
        }
        "elastic" => {
            if u <= 0.0 || u >= 1.0 {
                u
            } else {
                2f32.powf(-10.0 * u) * ((u * 10.0 - 0.75) * (std::f32::consts::TAU / 3.0)).sin() + 1.0
            }
        }
        "bounce" => {
            let (n1, d1) = (7.5625, 2.75);
            if u < 1.0 / d1 {
                n1 * u * u
            } else if u < 2.0 / d1 {
                let u = u - 1.5 / d1;
                n1 * u * u + 0.75
            } else if u < 2.5 / d1 {
                let u = u - 2.25 / d1;
                n1 * u * u + 0.9375
            } else {
                let u = u - 2.625 / d1;
                n1 * u * u + 0.984375
            }
        }
        _ => u * u * (3.0 - 2.0 * u), // inout / smooth
    }
}

#[derive(Clone)]
struct TKey {
    t: f32,
    v: [f32; 3],
    ease: String,
}
/// One channel: keys sorted by time.
#[derive(Clone, Default)]
struct Track(Vec<TKey>);
impl Track {
    fn at(&self, t: f32, dur: f32, looped: bool) -> Option<[f32; 3]> {
        let k = &self.0;
        let n = k.len();
        if n == 0 {
            return None;
        }
        if n == 1 {
            return Some(k[0].v);
        }
        // index of the key at or before t
        let mut i0: i32 = -1;
        for (i, q) in k.iter().enumerate() {
            if q.t <= t + 1e-6 {
                i0 = i as i32;
            }
        }
        let get = |i: i32| -> (f32, &TKey) {
            if looped {
                let w = i.div_euclid(n as i32);
                let q = &k[i.rem_euclid(n as i32) as usize];
                (q.t + w as f32 * dur, q)
            } else {
                let q = &k[i.clamp(0, n as i32 - 1) as usize];
                (q.t, q)
            }
        };
        let (ta, a) = get(i0);
        let (tb, b) = get(i0 + 1);
        if tb - ta < 1e-6 {
            return Some(if looped || i0 >= 0 { a.v } else { b.v });
        }
        let u = ((t - ta) / (tb - ta)).clamp(0.0, 1.0);
        if b.ease == "smooth" {
            // Catmull-Rom through the neighboring keys: arcs through several keys without stops
            let (_, p) = get(i0 - 1);
            let (_, q) = get(i0 + 2);
            let (u2, u3) = (u * u, u * u * u);
            let mut o = [0.0; 3];
            for c in 0..3 {
                o[c] = 0.5 * ((2.0 * a.v[c]) + (-p.v[c] + b.v[c]) * u + (2.0 * p.v[c] - 5.0 * a.v[c] + 4.0 * b.v[c] - q.v[c]) * u2 + (-p.v[c] + 3.0 * a.v[c] - 3.0 * b.v[c] + q.v[c]) * u3);
            }
            return Some(o);
        }
        let e = ease(&b.ease, u);
        Some([mix(a.v[0], b.v[0], e), mix(a.v[1], b.v[1], e), mix(a.v[2], b.v[2], e)])
    }
}

#[derive(Clone, Default)]
struct BoneTracks {
    rot: Track,
    pos: Track,
    scale: Track,
    stretch: Track,
}

/// Skeleton with lookups resolved once.
pub struct Rig {
    pub parent: Vec<Option<usize>>,
    pub joint: Vec<V3>,
    pub tip: Vec<V3>,
    pub index: HashMap<String, usize>,
    /// Bones in the subtree of each bone (itself included).
    pub subtree: Vec<Vec<usize>>,
    pub lod: Vec<f32>,
}
impl Rig {
    pub fn new(asset: &Asset, res: f32) -> Result<Rig, String> {
        let index: HashMap<String, usize> = asset.bones.iter().enumerate().map(|(i, b)| (b.name.clone(), i)).collect();
        let mut parent = Vec::new();
        for (i, b) in asset.bones.iter().enumerate() {
            let p = match &b.parent {
                Some(p) => {
                    let j = *index.get(p).ok_or(format!("bone {}: parent {} does not exist", b.name, p))?;
                    if j >= i {
                        return Err(format!("bone {}: parent {} must be listed before it", b.name, p));
                    }
                    Some(j)
                }
                None => None,
            };
            parent.push(p);
        }
        let n = asset.bones.len();
        let mut subtree = vec![Vec::new(); n];
        for i in 0..n {
            let mut j = Some(i);
            while let Some(q) = j {
                subtree[q].push(i);
                j = parent[q];
            }
        }
        let lod = asset
            .bones
            .iter()
            .map(|b| {
                let l = &b.lod_scale;
                if l.is_empty() {
                    return 1.0;
                }
                if res <= l[0][0] {
                    return l[0][1];
                }
                for w in l.windows(2) {
                    if res <= w[1][0] {
                        return mix(w[0][1], w[1][1], (res - w[0][0]) / (w[1][0] - w[0][0]).max(1e-6));
                    }
                }
                l[l.len() - 1][1]
            })
            .collect();
        Ok(Rig { parent, joint: asset.bones.iter().map(|b| V3::from(b.pos)).collect(), tip: asset.bones.iter().map(|b| b.tip.map(V3::from).unwrap_or(V3::from(b.pos) + v3(0.0, -1.0, 0.0))).collect(), index, subtree, lod })
    }
    pub fn rest(&self) -> Vec<Aff> {
        self.fk(&vec![Local::default(); self.joint.len()])
    }
    fn fk(&self, pose: &[Local]) -> Vec<Aff> {
        let mut out: Vec<Aff> = Vec::with_capacity(pose.len());
        for (i, l) in pose.iter().enumerate() {
            let s = l.scale.mulv(v3(1.0 / l.stretch.sqrt(), l.stretch, 1.0 / l.stretch.sqrt())) * self.lod[i];
            let m = Aff::translate(l.pos).mul(Aff::about(self.joint[i], M3::euler(l.rot.arr()).mul(M3::scale(s))));
            out.push(match self.parent[i] {
                Some(p) => out[p].mul(m),
                None => m,
            });
        }
        out
    }
    fn turn(&self, mats: &mut [Aff], bone: usize, pivot: V3, r: M3) {
        let a = Aff::about(pivot, r);
        for &j in &self.subtree[bone] {
            mats[j] = a.mul(mats[j]);
        }
    }
}

#[derive(Clone, Copy)]
pub struct Local {
    pub rot: V3,
    pub pos: V3,
    pub scale: V3,
    pub stretch: f32,
}
impl Default for Local {
    fn default() -> Self {
        Local { rot: V3::ZERO, pos: V3::ZERO, scale: v3(1.0, 1.0, 1.0), stretch: 1.0 }
    }
}

/// A capsule (or, with `c`, a thick triangle) in world space made by an effect (trail, particle).
#[derive(Clone, Debug)]
pub struct Extra {
    pub a: V3,
    pub b: V3,
    pub c: Option<V3>,
    pub ra: f32,
    pub rb: f32,
    pub material: String,
    pub blend: f32,
    pub group: u32,
    /// Ramp level relative to the base, fixed by the effect's age.
    pub level: i8,
}
/// Earlier pose of a bone subtree, drawn together with the current one (smear).
#[derive(Clone)]
pub struct Ghost {
    pub bones: Vec<usize>,
    pub mats: Vec<Aff>,
    /// 0 = newest .. 1 = oldest; older ghosts are thinner.
    pub age: f32,
}
#[derive(Clone)]
pub struct Frame {
    /// Rest space → posed model space, per bone.
    pub mats: Vec<Aff>,
    pub ghosts: Vec<Ghost>,
    pub extras: Vec<Extra>,
    pub shake: [f32; 2],
    pub flash: u32,
    pub pose_t: f32,
    /// True when the pose is the same as in the previous frame (hold or hit stop).
    pub held: bool,
}

pub struct Player<'a> {
    pub asset: &'a Asset,
    pub clip: &'a Clip,
    pub rig: Rig,
    tracks: Vec<BoneTracks>,
    ik: Vec<(usize, usize, Option<V3>, Track, Track, Option<usize>)>,
}

impl<'a> Player<'a> {
    pub fn new(asset: &'a Asset, clip: &'a Clip, res: f32) -> Result<Player<'a>, String> {
        let rig = Rig::new(asset, res)?;
        let mut tracks = vec![BoneTracks::default(); asset.bones.len()];
        let mut keys: Vec<&Key> = clip.keys.iter().collect();
        keys.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap());
        for k in &keys {
            for (name, p) in &k.pose {
                let i = *rig.index.get(name).ok_or(format!("clip key at {}: bone {} does not exist", k.t, name))?;
                let e = if k.ease.is_empty() { "inout".to_string() } else { k.ease.clone() };
                if let Some(v) = p.rot {
                    tracks[i].rot.0.push(TKey { t: k.t, v, ease: e.clone() });
                }
                if let Some(v) = p.pos {
                    tracks[i].pos.0.push(TKey { t: k.t, v, ease: e.clone() });
                }
                if let Some(v) = p.scale {
                    tracks[i].scale.0.push(TKey { t: k.t, v, ease: e.clone() });
                }
                if let Some(v) = p.stretch {
                    tracks[i].stretch.0.push(TKey { t: k.t, v: [v, 0.0, 0.0], ease: e.clone() });
                }
            }
        }
        let mut ik = Vec::new();
        for c in &asset.ik {
            let u = *rig.index.get(&c.upper).ok_or(format!("ik {}: bone {} does not exist", c.name, c.upper))?;
            let l = *rig.index.get(&c.lower).ok_or(format!("ik {}: bone {} does not exist", c.name, c.lower))?;
            let (mut tp, mut tw) = (Track::default(), Track::default());
            for k in &keys {
                if let Some(q) = k.ik.get(&c.name) {
                    let e = if k.ease.is_empty() { "inout".to_string() } else { k.ease.clone() };
                    tp.0.push(TKey { t: k.t, v: q.pos, ease: e.clone() });
                    tw.0.push(TKey { t: k.t, v: [q.w, 0.0, 0.0], ease: e });
                }
            }
            let end = match &c.end {
                Some(e) => Some(*rig.index.get(e).ok_or(format!("ik {}: bone {} does not exist", c.name, e))?),
                None => None,
            };
            ik.push((u, l, c.pole.map(V3::from), tp, tw, end));
        }
        Ok(Player { asset, clip, rig, tracks, ik })
    }

    /// Bone matrices at pose time t: keys, oscillators, forward kinematics, IK. No springs.
    pub fn pose(&self, t: f32) -> Vec<Aff> {
        let c = self.clip;
        let dur = c.duration.max(1e-4);
        let t = if c.looped { t.rem_euclid(dur) } else { t.clamp(0.0, dur) };
        let mut loc = vec![Local::default(); self.tracks.len()];
        for (i, tr) in self.tracks.iter().enumerate() {
            if let Some(v) = tr.rot.at(t, dur, c.looped) {
                loc[i].rot = V3::from(v);
            }
            if let Some(v) = tr.pos.at(t, dur, c.looped) {
                loc[i].pos = V3::from(v);
            }
            if let Some(v) = tr.scale.at(t, dur, c.looped) {
                loc[i].scale = V3::from(v);
            }
            if let Some(v) = tr.stretch.at(t, dur, c.looped) {
                loc[i].stretch = v[0].max(0.05);
            }
        }
        for o in &c.osc {
            let Some(&i) = self.rig.index.get(&o.bone) else { continue };
            let s = o.amp * ((t / dur * o.freq + o.phase) * std::f32::consts::TAU).sin();
            match o.ch.as_str() {
                "rot.x" => loc[i].rot.x += s,
                "rot.y" => loc[i].rot.y += s,
                "rot.z" => loc[i].rot.z += s,
                "pos.x" => loc[i].pos.x += s,
                "pos.y" => loc[i].pos.y += s,
                "pos.z" => loc[i].pos.z += s,
                "stretch" => loc[i].stretch *= 1.0 + s,
                _ => {}
            }
        }
        let mut mats = self.rig.fk(&loc);
        for (u, l, pole, tp, tw, end) in &self.ik {
            let (Some(target), Some(w)) = (tp.at(t, dur, c.looped), tw.at(t, dur, c.looped)) else { continue };
            if w[0] <= 0.001 {
                continue;
            }
            let keep = end.map(|e| mats[e].r);
            let a = mats[*u].apply(self.rig.joint[*u]);
            let b = mats[*l].apply(self.rig.joint[*l]);
            let e = mats[*l].apply(self.rig.tip[*l]);
            let goal = e.lerp(V3::from(target), w[0].clamp(0.0, 1.0));
            let (la, lb) = ((b - a).len(), (e - b).len());
            let to = goal - a;
            let d = to.len().clamp((la - lb).abs() + 1e-3, la + lb - 1e-3);
            let dir = to.norm();
            let hint = pole.map(|p| mats[*u].r.apply(p)).unwrap_or(b - a);
            let mut perp = hint - dir * hint.dot(dir);
            if perp.len() < 1e-4 {
                perp = v3(0.0, 0.0, 1.0) - dir * dir.z;
            }
            let perp = perp.norm();
            let ca = ((la * la + d * d - lb * lb) / (2.0 * la * d)).clamp(-1.0, 1.0);
            let b2 = a + dir * (la * ca) + perp * (la * (1.0 - ca * ca).max(0.0).sqrt());
            self.rig.turn(&mut mats, *u, a, M3::from_to(b - a, b2 - a));
            let e1 = mats[*l].apply(self.rig.tip[*l]);
            self.rig.turn(&mut mats, *l, b2, M3::from_to(e1 - b2, a + dir * d - b2));
            // the end bone goes back to the orientation it had before the chain was solved (a foot stays flat)
            if let (Some(e), Some(r0)) = (*end, keep) {
                let j = mats[e].apply(self.rig.joint[e]);
                let back = r0.mul(mats[e].r.inverse());
                self.rig.turn(&mut mats, e, j, back);
            }
        }
        mats
    }

    /// Real-time length in output frames.
    pub fn frame_count(&self) -> usize {
        let stops: f32 = self.clip.hitstops.iter().map(|h| h.dur).sum();
        (((self.clip.duration + stops) * FPS).round() as usize).max(1)
    }

    /// Real time → (pose time, active hit stop and time into it).
    fn remap(&self, real: f32) -> (f32, Option<(&HitStop, f32)>) {
        let mut tp = real;
        let mut stops: Vec<&HitStop> = self.clip.hitstops.iter().collect();
        stops.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap());
        for h in stops {
            if tp > h.t {
                let over = tp - h.t;
                if over < h.dur {
                    return (h.t, Some((h, over)));
                }
                tp -= h.dur;
            }
        }
        (tp, None)
    }

    /// All frames of the clip at 60 fps.
    pub fn bake(&self) -> Vec<Frame> {
        let n = self.frame_count();
        let c = self.clip;
        let springs: Vec<(usize, &Spring)> = self.asset.springs.iter().filter_map(|s| self.rig.index.get(&s.bone).map(|&i| (i, s))).collect();
        let mut state: Vec<Option<(V3, V3)>> = vec![None; springs.len()];
        let passes = if c.looped && !springs.is_empty() { 3 } else { 1 };
        let mut out = Vec::with_capacity(n);
        let dt = 1.0 / FPS;
        for pass in 0..passes {
            let mut last_tq = f32::NAN;
            for f in 0..n {
                let real = f as f32 * dt;
                let (tp, stop) = self.remap(real);
                let on = c.on.max(1) as f32;
                let tq = if c.on > 1 { (tp * FPS / on + 1e-3).floor() * on / FPS } else { tp };
                let mut mats = self.pose(tq);
                // spring bones: the tip is a damped point mass pulled toward its animated position
                for (si, (b, s)) in springs.iter().enumerate() {
                    let j = mats[*b].apply(self.rig.joint[*b]);
                    let target = mats[*b].apply(self.rig.tip[*b]);
                    let (mut p, mut v) = state[si].unwrap_or((target, V3::ZERO));
                    if stop.is_none() {
                        for _ in 0..4 {
                            let h = dt / 4.0;
                            let acc = (target - p) * s.stiffness - v * s.damping + v3(0.0, -s.gravity, 0.0);
                            v = v + acc * h;
                            p = p + v * h;
                        }
                    }
                    let da = (target - j).norm();
                    // the mass can pass through the joint when the parent moves along the bone; then its direction is undefined
                    let mut ds = if (p - j).len() > 1e-5 { (p - j).norm() } else { da };
                    let ang = da.dot(ds).clamp(-1.0, 1.0).acos();
                    let lim = s.limit * RAD;
                    if ang > lim {
                        let mut ax = da.cross(ds);
                        if ax.len() <= 1e-6 {
                            // exactly opposite: any axis perpendicular to the bone
                            ax = da.cross(if da.z.abs() < 0.9 { v3(0.0, 0.0, 1.0) } else { v3(1.0, 0.0, 0.0) });
                        }
                        ds = M3::axis_angle(ax.norm(), lim).apply(da);
                        p = j + ds * (target - j).len();
                        // the part of the velocity that drives the mass further past the limit is removed
                        let out = (p - target).norm();
                        let vo = v.dot(out);
                        if vo > 0.0 {
                            v = v - out * vo;
                        }
                    }
                    state[si] = Some((p, v));
                    self.rig.turn(&mut mats, *b, j, M3::from_to(da, ds));
                }
                if pass + 1 < passes {
                    continue;
                }
                let mut fr = Frame { mats, ghosts: vec![], extras: vec![], shake: [0.0, 0.0], flash: 0, pose_t: tq, held: (tq - last_tq).abs() < 1e-6 };
                last_tq = tq;
                if let Some((h, over)) = stop {
                    let k = (over * FPS).round() as i32;
                    if h.shake > 0.0 {
                        let decay = 1.0 - over / h.dur.max(1e-4);
                        let sgn = if k % 2 == 0 { 1.0 } else { -1.0 };
                        fr.shake = [(sgn * h.shake * decay).round(), (if k % 4 < 2 { 0.0 } else { -sgn * h.shake * 0.5 * decay }).round()];
                    }
                    if k < 2 {
                        fr.flash = h.flash;
                    }
                }
                for sm in &c.smears {
                    if tp < sm.from || tp > sm.to {
                        continue;
                    }
                    let Some(&b) = self.rig.index.get(&sm.bone) else { continue };
                    let nsm = sm.samples.max(1);
                    for j in 1..=nsm {
                        let back = sm.span * j as f32 / nsm as f32;
                        fr.ghosts.push(Ghost { bones: self.rig.subtree[b].clone(), mats: self.pose((tp - back).max(sm.from - sm.span)), age: j as f32 / nsm as f32 });
                    }
                }
                for (ti, tr) in c.trails.iter().enumerate() {
                    if tp < tr.from || tp > tr.to + tr.life {
                        continue;
                    }
                    let Some(&b) = self.rig.index.get(&tr.bone) else { continue };
                    let (t1, t0) = (tp.min(tr.to), (tp - tr.life).max(tr.from));
                    if t1 - t0 < 1e-4 {
                        continue;
                    }
                    // crescent ribbon: the surface swept by the outer part of the segment, as thick triangles;
                    // the newest edge reaches furthest down the blade, the oldest end tapers to the tip
                    let k = 12;
                    let (pa, pb) = (V3::from(tr.a), V3::from(tr.b));
                    let at = |i: usize| {
                        let u = i as f32 / k as f32;
                        let m = self.pose(mix(t0, t1, u));
                        (m[b].apply(pa.lerp(pb, 1.0 - 0.5 * u * u)), m[b].apply(pb))
                    };
                    let mut prev = at(0);
                    for i in 0..k {
                        let cur = at(i + 1);
                        let u = (i as f32 + 0.5) / k as f32;
                        let level = if u > 0.78 { 2 } else if u > 0.5 { 1 } else if u > 0.25 { 0 } else { -1 };
                        let w = tr.width * (0.1 + 0.9 * u);
                        for (a, bb, c) in [(prev.0, prev.1, cur.1), (prev.0, cur.1, cur.0)] {
                            fr.extras.push(Extra { a, b: bb, c: Some(c), ra: w, rb: w, material: tr.material.clone(), blend: 0.0, group: 1000 + ti as u32, level });
                        }
                        prev = cur;
                    }
                }
                let total = n as f32 * dt;
                for (bi, bu) in c.bursts.iter().enumerate() {
                    let bone = bu.bone.as_ref().and_then(|b| self.rig.index.get(b)).copied();
                    for i in 0..bu.n {
                        let seed = bu.seed.wrapping_mul(7919).wrapping_add(bi as u32 * 131 + i * 17);
                        let te = bu.t + bu.span * hash1(seed);
                        let mut age = real - te;
                        if c.looped {
                            age = age.rem_euclid(total);
                        }
                        if age < 0.0 || age >= bu.life {
                            continue;
                        }
                        let origin = match bone {
                            Some(b) => self.pose(self.remap(te).0)[b].apply(V3::from(bu.pos)),
                            None => V3::from(bu.pos),
                        };
                        let rnd = v3(hash1(seed + 1) * 2.0 - 1.0, hash1(seed + 2) * 2.0 - 1.0, hash1(seed + 3) * 2.0 - 1.0).norm();
                        let d = V3::from(bu.dir);
                        let dir = if d.len() < 1e-5 { rnd } else { (d.norm() * (1.0 - bu.spread) + rnd * bu.spread).norm() };
                        let vel = dir * (bu.speed * (0.55 + 0.9 * hash1(seed + 4)));
                        let ta = if bu.drag > 0.0 { (1.0 - (-bu.drag * age).exp()) / bu.drag } else { age };
                        let mut p = origin + vel * ta + v3(0.0, -0.5 * bu.gravity * age * age, 0.0);
                        let r = bu.size * 0.5 * (1.0 - age / bu.life).powf(0.6) * (0.7 + 0.6 * hash1(seed + 5));
                        let mut tail = 0.012;
                        if let Some(fl) = bu.floor {
                            if p.y < fl + r {
                                p.y = fl + r;
                                tail = 0.0;
                            }
                        }
                        fr.extras.push(Extra { c: None, a: p, b: p - vel * (tail * (1.0 - age / bu.life)), ra: r, rb: r * 0.7, material: bu.material.clone(), blend: 0.0, group: 2000 + bi as u32, level: if age < bu.life * 0.35 { 2 } else if age < bu.life * 0.7 { 1 } else { 0 } });
                    }
                }
                out.push(fr);
            }
        }
        out
    }
}

/// Frame of the rest pose.
pub fn rest_frame(asset: &Asset, res: f32) -> Result<Frame, String> {
    let rig = Rig::new(asset, res)?;
    Ok(Frame { mats: rig.rest(), ghosts: vec![], extras: vec![], shake: [0.0, 0.0], flash: 0, pose_t: 0.0, held: false })
}
