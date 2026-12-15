// Pixel-art renderer: orthographic sphere tracing of the implicit scene into a per-pixel surface buffer,
// semantic resolve of sub-samples, ramp-index shading per material class, cluster cleanup in index space,
// colored selective outlines, and aligned output channels.
use crate::anim::Frame;
use crate::color::*;
use crate::math::*;
use crate::sdf::*;
use crate::spec::*;
use rayon::prelude::*;
use std::collections::HashMap;

pub const KINDS: [&str; 10] = ["matte", "cloth", "skin", "metal", "chitin", "wood", "stone", "liquid", "energy", "flat"];
pub const RAMP_MAX: usize = 8;

/// Shading constants of a material class. The runtime shader uses the same table (see relight.rs).
#[derive(Clone, Copy, Debug)]
pub struct KindParams {
    pub wrap: f32,
    pub deep: f32,
    pub shadow: f32,
    pub light: f32,
    pub spec_p: f32,
    pub spec_thr: f32,
    pub rim: f32,
    pub aow: f32,
}
pub fn level_for(kind: u8, tone: f32, spec: f32, nz: f32, ry: f32, hi_res: bool, gloss: f32) -> i8 {
    level_of(kind, &kind_params(kind), tone, spec, nz, ry, hi_res, gloss)
}
pub fn kind_params(kind: u8) -> KindParams {
    let k = |wrap, deep, shadow, light, spec_p, spec_thr, rim, aow| KindParams { wrap, deep, shadow, light, spec_p, spec_thr, rim, aow };
    match kind {
        1 => k(0.15, 0.10, 0.34, 0.70, 0.0, 0.0, 0.3, 1.0),
        2 => k(0.30, 0.09, 0.30, 0.70, 0.0, 0.0, 0.4, 0.8),
        3 => k(0.00, 0.12, 0.40, 0.64, 18.0, 0.55, 1.0, 1.2),
        4 => k(0.05, 0.11, 0.36, 0.68, 28.0, 0.60, 1.0, 1.0),
        5 => k(0.12, 0.10, 0.34, 0.72, 0.0, 0.0, 0.3, 1.0),
        6 => k(0.00, 0.12, 0.38, 0.72, 0.0, 0.0, 0.3, 1.4),
        7 => k(0.60, 0.07, 0.28, 0.60, 40.0, 0.50, 1.2, 0.5),
        _ => k(0.08, 0.10, 0.34, 0.70, 0.0, 0.0, 0.5, 1.0),
    }
}
fn ramp_rule(kind: u8, st: &Style, m: &Material) -> RampRule {
    let (dd, dl, hd, hl, cd, cl) = match kind {
        1 => (0.120, 0.095, 16.0, 11.0, 1.00, 0.85),
        2 => (0.105, 0.080, 16.0, 10.0, 1.10, 0.80),
        3 => (0.150, 0.130, 20.0, 14.0, 0.98, 0.55),
        4 => (0.130, 0.105, 18.0, 12.0, 1.02, 0.70),
        5 => (0.110, 0.080, 12.0, 8.0, 0.98, 0.85),
        6 => (0.120, 0.090, 16.0, 6.0, 0.92, 0.80),
        7 => (0.105, 0.100, 22.0, 20.0, 1.05, 0.60),
        8 => (0.120, 0.110, 25.0, 30.0, 1.00, 0.50),
        _ => (0.120, 0.095, 16.0, 10.0, 0.98, 0.82),
    };
    let c = st.contrast * m.contrast.unwrap_or(1.0);
    RampRule {
        below: 2,
        above: 2,
        d_dark: dd * c,
        d_light: dl * c,
        hue_dark: hd * st.hue_shift,
        hue_light: hl * st.hue_shift,
        chroma_dark: cd,
        chroma_light: cl,
        shadow_hue: m.shadow_hue.unwrap_or(if kind == 2 { 10.0 } else { st.shadow_hue }),
        light_hue: m.light_hue.unwrap_or(st.light_hue),
    }
}

#[derive(Clone, Debug)]
pub struct MatInfo {
    pub name: String,
    pub kind: u8,
    pub ramp: Vec<Rgb>,
    pub base: usize,
    pub emission: f32,
    pub outline: Rgb,
    pub round: f32,
    pub dither: bool,
    pub gloss: f32,
}

/// Everything derived from the asset and style once per render job.
pub struct Ctx {
    pub style: Style,
    pub mats: Vec<MatInfo>,
    mat_idx: HashMap<String, u16>,
    group_idx: HashMap<String, u16>,
    part_idx: HashMap<String, u16>,
    bone_idx: HashMap<String, usize>,
    kinds: Vec<Kind>,
    pub size: f32,
    pub pivot: [f32; 2],
}

fn mirror_name(n: &str) -> String {
    for (a, b) in [("_l", "_r"), ("_L", "_R"), (".l", ".r"), (".L", ".R")] {
        if let Some(s) = n.strip_suffix(a) {
            return format!("{s}{b}");
        }
        if let Some(s) = n.strip_suffix(b) {
            return format!("{s}{a}");
        }
    }
    if let Some(s) = n.strip_suffix('L') {
        return format!("{s}R");
    }
    if let Some(s) = n.strip_suffix('R') {
        return format!("{s}L");
    }
    n.to_string()
}

pub struct Landmark {
    pub c: V3,
    pub size: [u32; 2],
    pub mat: u16,
    pub part: u16,
    pub reach: f32,
}

impl Ctx {
    pub fn new(asset: &Asset, style: &Style) -> Result<Ctx, String> {
        let pal: Vec<Rgb> = style.palette.iter().map(|h| parse_hex(h)).collect();
        let mut mats = Vec::new();
        let mut mat_idx = HashMap::new();
        // the model's materials first, so a put-together asset (fx::assemble) gives them the same ids as the model
        // alone; the placed FX assets' after them
        let placed = |n: &str| asset.fx_from.is_some() && crate::fx::placed_name(n);
        let order = asset.materials.iter().filter(|(n, _)| !placed(n)).chain(asset.materials.iter().filter(|(n, _)| placed(n)));
        let mut body_mats = 0;
        for (name, m) in order {
            body_mats += !placed(name) as usize;
            let kind = KINDS.iter().position(|k| *k == m.kind).unwrap_or(0) as u8;
            let mut base = parse_hex(&m.color);
            if style.saturation != 1.0 {
                let [l, c, h] = to_oklch(base);
                base = from_oklch(l, c * style.saturation, h);
            }
            let (mut ramp, mut bi) = match &m.ramp {
                Some(r) if !r.is_empty() => (r.iter().take(RAMP_MAX).map(|h| parse_hex(h)).collect::<Vec<_>>(), m.base.unwrap_or(r.len() / 2).min(r.len().min(RAMP_MAX) - 1)),
                _ if kind == 9 => (vec![base], 0),
                _ => make_ramp(base, &ramp_rule(kind, style, m)),
            };
            if !pal.is_empty() {
                ramp = snap_ramp(&ramp, &pal);
            }
            bi = bi.min(ramp.len() - 1);
            let outline = match &m.outline {
                Some(h) => parse_hex(h),
                None => {
                    let [l, c, h] = to_oklch(ramp[0]);
                    let o = from_oklch((l * 0.62).max(0.08), c * 0.9, hue_toward(h, style.shadow_hue, 12.0));
                    if pal.is_empty() {
                        o
                    } else {
                        snap_ramp(&[o], &pal)[0]
                    }
                }
            };
            mat_idx.insert(name.clone(), mats.len() as u16);
            mats.push(MatInfo { name: name.clone(), kind, ramp, base: bi, emission: m.emission, outline, round: m.round.unwrap_or(0.0), dither: m.dither, gloss: m.gloss.unwrap_or(1.0) });
        }
        // FX pixels are not in the packed texture (only in the FX color layers), so placed FX materials do not count
        if body_mats > 32 {
            return Err(format!("{body_mats} materials; an asset can have at most 32 (the packed texture stores the id in 5 bits)"));
        }
        let mut group_idx = HashMap::new();
        let mut part_idx = HashMap::new();
        let mut kinds = Vec::new();
        for s in &asset.shapes {
            if !mat_idx.contains_key(&s.material) {
                return Err(format!("shape {}: material {} does not exist", s.name, s.material));
            }
            if let Some(r) = &s.region {
                if !mat_idx.contains_key(&r.material) {
                    return Err(format!("shape {}: region material {} does not exist", s.name, r.material));
                }
            }
            let n = group_idx.len() as u16;
            group_idx.entry(s.group.clone()).or_insert(n);
            let p = s.part.clone().unwrap_or(s.group.clone());
            let n = part_idx.len() as u16;
            part_idx.entry(p).or_insert(n);
            kinds.push(Kind::from(&s.prim));
        }
        let bone_idx: HashMap<String, usize> = asset.bones.iter().enumerate().map(|(i, b)| (b.name.clone(), i)).collect();
        for s in &asset.shapes {
            if !bone_idx.contains_key(&s.bone) {
                return Err(format!("shape {}: bone {} does not exist", s.name, s.bone));
            }
        }
        Ok(Ctx { style: style.clone(), mats, mat_idx, group_idx, part_idx, bone_idx, kinds, size: asset.view.size.max(1e-3), pivot: if style.pivot_fixed { asset.view.pivot } else { asset.view.at(style.elev, style.projection == "oblique") } })
    }

    pub fn px(&self) -> f32 {
        self.size / self.style.res as f32
    }

    /// World → camera rotation (u right, v up, w toward the viewer) and the matrix that turns
    /// camera-space gradients into view-space normals.
    fn camera(&self) -> (M3, M3) {
        let st = &self.style;
        let view = M3::rx(st.elev).mul(M3::ry(-st.angle));
        if st.projection == "oblique" {
            // heights stay unforeshortened; depth (z) moves the image up by sin(elev)
            let s = (st.elev * RAD).sin();
            let c = M3([1.0, 0.0, 0.0, 0.0, 1.0, -s, 0.0, 0.0, 1.0]).mul(M3::ry(-st.angle));
            (c, view.mul(c.transpose()))
        } else {
            (view, M3::ID)
        }
    }

    pub fn compile(&self, asset: &Asset, frame: &Frame) -> (Scene, Vec<Landmark>, M3) {
        self.compile_pass(asset, frame, Pass::All)
    }
    /// The scene of one pass: the body (shapes, smear ghosts), the FX (trails, particles) or both.
    pub fn compile_pass(&self, asset: &Asset, frame: &Frame, pass: Pass) -> (Scene, Vec<Landmark>, M3) {
        let st = &self.style;
        let res = st.res as f32;
        let px = self.px();
        let (c, nfix) = self.camera();
        let mut cam = Aff { r: c, t: V3::ZERO };
        if st.snap && !asset.bones.is_empty() {
            // whole-pixel root motion: the root joint lands on the pixel grid, the rest of the pose stays continuous
            let j = V3::from(asset.bones[0].pos);
            let d = c.apply(frame.mats[0].apply(j) - j);
            cam.t = v3((d.x / px).round() * px - d.x, (d.y / px).round() * px - d.y, 0.0);
        }
        let mut prims: Vec<CPrim> = Vec::new();
        let mut marks = Vec::new();
        let flip = M3::scale(v3(-1.0, 1.0, 1.0));
        // shapes from `fx_from` on are placed FX assets' (fx::assemble): drawn in the FX pass, with the effects
        let from = asset.fx_from.unwrap_or(asset.shapes.len()).min(asset.shapes.len());
        let range = match pass {
            Pass::All => 0..asset.shapes.len(),
            Pass::Body => 0..from,
            Pass::Fx => from..asset.shapes.len(),
        };
        for si in range {
            let s = &asset.shapes[si];
            if res < s.lod[0] || res > s.lod[1] {
                continue;
            }
            if !frame.off.is_empty() && frame.off[self.bone_idx[&s.bone]] {
                continue;
            }
            let kind = &self.kinds[si];
            let local = Aff { r: M3::euler(s.rot).mul(M3::scale(v3(s.scale, s.scale, s.scale))), t: V3::from(s.pos) };
            let mut insts: Vec<Aff> = vec![Aff::ID];
            match &s.repeat {
                Some(Repeat::Radial { n, axis, center, angle }) => {
                    let ax = match axis.as_str() {
                        "x" => v3(1.0, 0.0, 0.0),
                        "z" => v3(0.0, 0.0, 1.0),
                        _ => v3(0.0, 1.0, 0.0),
                    };
                    let step = match angle {
                        Some(a) => a / (*n as f32 - 1.0).max(1.0),
                        None => 360.0 / *n as f32,
                    };
                    insts = (0..*n).map(|i| Aff::about(V3::from(*center), M3::axis_angle(ax, i as f32 * step * RAD))).collect();
                }
                Some(Repeat::Linear { n, step, scale }) => {
                    insts = (0..*n)
                        .map(|i| {
                            let k = scale.powi(i as i32);
                            Aff::translate(V3::from(*step) * i as f32).mul(Aff::about(V3::from(s.pos), M3::scale(v3(k, k, k))))
                        })
                        .collect();
                }
                None => {}
            }
            let mat = self.mat_idx[&s.material];
            let part = self.part_idx[s.part.as_ref().unwrap_or(&s.group)];
            let group = self.group_idx[&s.group];
            let k = s.blend.unwrap_or(asset.groups.get(&s.group).map(|g| g.blend).unwrap_or(0.0));
            let is_mark = s.landmark.is_some() && res <= s.landmark_max.unwrap_or(48.0);
            let thin = kind.thin() * s.scale;
            // thickness used by smear ghosts; a lathe has no single thickness, so a quarter of its bound stands in
            let gthin = if thin > 1e3 { kind.bound().1 * s.scale * 0.25 } else { thin };
            let mut inflate = s.inflate;
            if s.min_px > 0.0 {
                inflate += (s.min_px * px * 0.5 - thin).max(0.0);
            }
            // detail emphasis or omission: displacement under a third of a pixel is dropped, up to one pixel it is raised to one
            let pattern = s.pattern.as_ref().and_then(|p| {
                let amp_px = p.amp * s.scale / px;
                if amp_px < 0.33 {
                    return None;
                }
                let axis = p.axis.map(V3::from).unwrap_or(v3(0.0, 1.0, 0.0)).norm();
                let o = if axis.y.abs() < 0.9 { v3(0.0, 1.0, 0.0) } else { v3(1.0, 0.0, 0.0) };
                let e1 = axis.cross(o).norm();
                let kind_id = match p.kind.as_str() {
                    "scales" => 0,
                    "plates" => 1,
                    "fur" => 2,
                    "noise" => 3,
                    _ => 4,
                };
                let boost = if amp_px < 1.0 { 1.0 / amp_px } else { 1.0 };
                Some(CPattern { kind: kind_id, size: (p.size).max(3.0 * px / s.scale), amp: p.amp * boost, axis, e1, e2: axis.cross(e1), rc: kind.bound().1 * 0.6 })
            });
            let region = s.region.as_ref().and_then(|r| {
                let kind_id = match r.kind.as_str() {
                    "stripes" => 0,
                    "spots" => 1,
                    "above" | "front" => 2,
                    "below" => 3,
                    _ => 4,
                };
                let thr = r.threshold.unwrap_or(match kind_id {
                    0 => 0.5,
                    1 => 0.3,
                    _ => 0.55,
                });
                // stripes and spots thinner than about a pixel are left out
                let feat = match kind_id {
                    0 => r.size * thr.min(1.0 - thr),
                    1 => r.size * thr * 2.0,
                    _ => 1e9,
                } * s.scale;
                if feat < 1.1 * px {
                    return None;
                }
                let axis = r.axis.map(V3::from).unwrap_or(if r.kind == "front" { v3(0.0, 0.0, 1.0) } else { v3(0.0, 1.0, 0.0) }).norm();
                Some(CRegion { kind: kind_id, size: r.size, offset: r.offset, axis, thr, mat: self.mat_idx[&r.material] })
            });
            let sides: &[bool] = if s.mirror { &[false, true] } else { &[false] };
            for &mir in sides {
                let bname = if mir { mirror_name(&s.bone) } else { s.bone.clone() };
                let bi = *self.bone_idx.get(&bname).unwrap_or(&self.bone_idx[&s.bone]);
                let mut variants: Vec<(Aff, f32)> = vec![(frame.mats[bi], 0.0)];
                for g in &frame.ghosts {
                    if g.bones.contains(&bi) {
                        variants.push((g.mats[bi], g.age));
                    }
                }
                for (vi, (w, age)) in variants.iter().enumerate() {
                    let mut base = cam.mul(*w);
                    if mir {
                        base = base.mul(Aff::rot(flip));
                    }
                    for (ii, inst) in insts.iter().enumerate() {
                        let fwd = base.mul(*inst).mul(local);
                        let (lc, lr) = kind.bound();
                        if is_mark {
                            if vi == 0 {
                                marks.push(Landmark { c: fwd.apply(lc), size: s.landmark.unwrap(), mat, part, reach: lr * s.scale * 2.5 + px });
                            }
                            continue;
                        }
                        let sc = fwd.r.min_scale();
                        let grow = if s.bend != 0.0 || s.twist != 0.0 { 1.6 } else { 1.0 };
                        let infl = inflate - age * 0.45 * gthin;
                        prims.push(CPrim {
                            inv: fwd.inverse(),
                            rest_inv: base.inverse(),
                            corr: sc * if pattern.is_some() || s.bend != 0.0 || s.twist != 0.0 { 0.75 } else { 1.0 } * if matches!(kind, Kind::Extrude(_, _, _, b) if *b > 0.0) { 0.8 } else { 1.0 },
                            kind: kind.clone(),
                            bc: fwd.apply(lc),
                            br: lr * grow * (fwd.r.0.iter().map(|x| x.abs()).fold(0.0, f32::max) * 1.74).min(sc * 4.0).max(sc) + infl.max(0.0) + pattern.as_ref().map(|p| p.amp).unwrap_or(0.0),
                            group,
                            op: s.op,
                            k: if *age > 0.0 { k.max(gthin * 1.5) } else { k },
                            mat,
                            part,
                            priority: s.priority,
                            inflate: infl,
                            pattern: pattern.clone(),
                            region: region.clone(),
                            bend: s.bend,
                            twist: s.twist,
                            shape: si as u32,
                            shadow: s.shadow,
                            level: 127,
                            uid: if vi == 0 { 1 + (si as u32) * 128 + (mir as u32) * 64 + (ii as u32).min(63) } else { 0 },
                        });
                    }
                }
            }
        }
        let fx_part = self.part_idx.len() as u16;
        let extras = if pass == Pass::Body { &[][..] } else { &frame.extras[..] };
        for (i, e) in extras.iter().enumerate() {
            let Some(&mat) = self.mat_idx.get(&e.material) else { continue };
            let kind = match e.c {
                Some(c) => Kind::Tri(e.a, e.b, c, e.ra.max(px * 0.3)),
                None => Kind::Capsule(e.a, e.b, e.ra.max(px * 0.5), e.rb.max(px * 0.35)),
            };
            let (lc, lr) = kind.bound();
            prims.push(CPrim { inv: cam.inverse(), rest_inv: cam.inverse(), corr: 1.0, kind, bc: cam.apply(lc), br: lr, group: (self.group_idx.len() as u32 + e.group) as u16, op: Op::Add, k: e.blend, mat, part: fx_part + (e.group / 1000) as u16, priority: 0, inflate: 0.0, pattern: None, region: None, bend: 0.0, twist: 0.0, shape: 1_000_000 + i as u32, shadow: false, level: e.level, uid: 0 });
        }
        prims.sort_by_key(|p| p.group);
        (Scene { prims }, marks, nfix)
    }
}

/// What one render pass draws. A frame with FX (trails, particles) is drawn as two passes, body and FX, so the FX can
/// be stored as layers of their own (`Layers::fx_front`, `fx_back`).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Pass {
    All,
    Body,
    Fx,
}

/// One rendered frame: aligned channels of the same size.
#[derive(Clone)]
pub struct Layers {
    pub w: usize,
    pub h: usize,
    /// Finished sprite (RGBA, sRGB).
    pub baked: Vec<u8>,
    /// Unlit base color (RGBA, sRGB).
    pub albedo: Vec<u8>,
    /// Shading normal, RGB = n * 0.5 + 0.5, x right, y up, z toward the viewer (linear data).
    pub normal: Vec<u8>,
    /// Geometric normal with the same encoding.
    pub normal_geo: Vec<u8>,
    /// Depth, 16 bit: 0.5 = pivot plane, larger = nearer; the full range spans `res` pixels.
    pub depth: Vec<u16>,
    pub ao: Vec<u8>,
    pub emission: Vec<u8>,
    /// R = material id, G = gloss, B = flags (1 outline, 2 inner line, 4 unlit), A = alpha.
    pub material: Vec<u8>,
    /// Screen motion since the previous frame in pixels (x right, y down): RG = (127.5 + 8 * pixels) / 255 (linear data).
    pub motion: Vec<u8>,
    /// Ramp index per pixel (255 = empty); used by tests and metrics.
    pub index: Vec<u8>,
    /// Frames with FX: the body alone (RGBA, sRGB; `baked` then holds body and FX together), and the FX pixels
    /// nearer than the body or where there is no body (`fx_front`) and those behind it (`fx_back`). A game draws
    /// back, body, front. Empty in a frame without FX. The other channels are the body's.
    pub body: Vec<u8>,
    pub fx_front: Vec<u8>,
    pub fx_back: Vec<u8>,
}
impl Layers {
    /// The body's colors: `body` in a frame with FX, else `baked`.
    pub fn body(&self) -> &[u8] {
        if self.body.is_empty() {
            &self.baked
        } else {
            &self.body
        }
    }
    pub fn has_fx(&self) -> bool {
        !self.fx_front.is_empty()
    }
}

#[derive(Clone, Copy)]
struct Px {
    prim: u32,
    mat: u16,
    part: u16,
    prio: i32,
    p: V3,
    n: V3,
    ng: V3,
    ao: f32,
    tone: f32,
    spec: f32,
    bounce: f32,
    level: i8,
    /// band before reflected light and cleanup; what the next frame's hysteresis compares against
    base: i8,
    line: u8,
    fixed: bool,
}
const EMPTY: Px = Px { prim: NONE, mat: 0, part: 0, prio: 0, p: V3::ZERO, n: V3::ZERO, ng: V3::ZERO, ao: 1.0, tone: 0.0, spec: 0.0, bounce: 0.0, level: 0, base: 0, line: 0, fixed: false };

/// Band choice of the previous frame per screen pixel, for temporal stability.
#[derive(Default, Clone)]
pub struct Stable {
    /// (shape + 1, material, level) of each pixel of the previous frame; shape 0 = empty or fixed
    prev: Vec<(u32, u16, i8)>,
    /// Rest → camera matrix of each primitive instance in the previous frame (motion vectors).
    prev_fwd: HashMap<u32, Aff>,
}
const TS: usize = 8;
struct Tiles {
    tx: usize,
    ty: usize,
    lists: Vec<Vec<u32>>,
    near: Vec<f32>,
    far: Vec<f32>,
}

struct View<'a> {
    scene: &'a Scene,
    tiles: &'a Tiles,
    res: usize,
    px: f32,
    ox: f32,
    oy: f32,
}
impl<'a> View<'a> {
    #[inline]
    fn uv(&self, x: f32, y: f32) -> (f32, f32) {
        ((x - self.ox) * self.px, (self.oy - y) * self.px)
    }
    #[inline]
    fn tile_at(&self, p: V3) -> Option<usize> {
        let x = p.x / self.px + self.ox;
        let y = self.oy - p.y / self.px;
        if x < 0.0 || y < 0.0 || x >= self.res as f32 || y >= self.res as f32 {
            return None;
        }
        Some((y as usize / TS) * self.tiles.tx + x as usize / TS)
    }
    /// Scene distance at any camera-space point (the tile under the point lists every primitive that projects there).
    #[inline]
    fn dist(&self, p: V3) -> f32 {
        match self.tile_at(p) {
            Some(t) => self.scene.eval(p, &self.tiles.lists[t]).0,
            None => 1e9,
        }
    }
    /// Candidates of tile t whose bound reaches the pixel column at (u, v) within `pad`.
    fn column(&self, t: usize, u: f32, v: f32, pad: f32, out: &mut [u32; 64]) -> usize {
        let mut n = 0;
        for &i in &self.tiles.lists[t] {
            let c = &self.scene.prims[i as usize];
            let r = c.br + c.k + pad;
            let (dx, dy) = (c.bc.x - u, c.bc.y - v);
            if dx * dx + dy * dy <= r * r && n < 64 {
                out[n] = i;
                n += 1;
            }
        }
        n
    }
    /// Beam along the view axis around (u, v) with radius `rad`: the depth down to which no surface comes
    /// within `rad` of the axis, or None when the whole beam is empty. Rays inside the beam start there.
    fn beam(&self, list: &[u32], u: f32, v: f32, rad: f32) -> Option<f32> {
        if list.is_empty() {
            return None;
        }
        let (mut w, mut end) = (f32::MIN, f32::MAX);
        for &i in list {
            let c = &self.scene.prims[i as usize];
            w = w.max(c.bc.z + c.br);
            end = end.min(c.bc.z - c.br);
        }
        for _ in 0..64 {
            let d = self.scene.eval(v3(u, v, w), list).0;
            if d <= rad * 1.05 {
                return Some(w);
            }
            w -= d - rad;
            if w < end {
                return None;
            }
        }
        Some(w)
    }
    /// Sphere tracing from depth `start` down to `stop` (or the back of the candidates when None).
    fn march(&self, list: &[u32], u: f32, v: f32, start: f32, stop: Option<f32>) -> Option<(f32, u32)> {
        if list.is_empty() {
            return None;
        }
        let mut end = f32::MAX;
        for &i in list {
            let c = &self.scene.prims[i as usize];
            end = end.min(c.bc.z - c.br);
        }
        if let Some(e) = stop {
            end = end.max(e);
        }
        let mut w = start;
        let eps = self.px * 0.04;
        let mut prev = w;
        for _ in 0..56 {
            let (d, o) = self.scene.eval(v3(u, v, w), list);
            if d < eps {
                if o == NONE {
                    return None;
                }
                if d < -eps {
                    // stepped through the surface: find the crossing between the last two depths
                    let (mut a, mut b) = (prev, w);
                    for _ in 0..6 {
                        let mid = (a + b) * 0.5;
                        if self.scene.eval(v3(u, v, mid), list).0 < eps {
                            b = mid;
                        } else {
                            a = mid;
                        }
                    }
                    w = b;
                }
                return Some((w, o));
            }
            prev = w;
            // near a surface the ray advances by at least a pixel of depth; a crossing is found by the bisection above
            w -= (d * 0.95).max(self.px);
            if w < end {
                return None;
            }
        }
        None
    }
    fn grad_in(&self, list: &[u32], p: V3, h: f32) -> V3 {
        let k = [v3(1.0, -1.0, -1.0), v3(-1.0, -1.0, 1.0), v3(-1.0, 1.0, -1.0), v3(1.0, 1.0, 1.0)];
        let mut g = V3::ZERO;
        for e in k {
            g = g + e * self.scene.eval(p + e * h, list).0;
        }
        g.norm()
    }
}

fn build_tiles(scene: &Scene, res: usize, px: f32, ox: f32, oy: f32, pad: f32) -> Tiles {
    let tx = res.div_ceil(TS);
    let ty = tx;
    let mut lists = vec![Vec::new(); tx * ty];
    let mut near = vec![f32::MIN; tx * ty];
    let mut far = vec![f32::MAX; tx * ty];
    for (i, c) in scene.prims.iter().enumerate() {
        let r = c.br + c.k + pad;
        let x0 = (((c.bc.x - r) / px + ox) / TS as f32).floor().max(0.0) as usize;
        let x1 = (((c.bc.x + r) / px + ox) / TS as f32).floor().min(tx as f32 - 1.0);
        let y0 = ((oy - (c.bc.y + r) / px) / TS as f32).floor().max(0.0) as usize;
        let y1 = ((oy - (c.bc.y - r) / px) / TS as f32).floor().min(ty as f32 - 1.0);
        if x1 < 0.0 || y1 < 0.0 {
            continue;
        }
        for y in y0..=(y1 as usize) {
            for x in x0..=(x1 as usize) {
                let t = y * tx + x;
                lists[t].push(i as u32);
                near[t] = near[t].max(c.bc.z + c.br);
                far[t] = far[t].min(c.bc.z - c.br);
            }
        }
    }
    Tiles { tx, ty, lists, near, far }
}

/// Number of ramp steps below and above the base that the sprite height allows.
fn level_range(st: &Style) -> (i8, i8) {
    let auto = if st.res <= 20 {
        3
    } else if st.res <= 40 {
        4
    } else {
        5
    };
    match if st.bands == 0 { auto } else { st.bands } {
        0..=2 => (-1, 0),
        3 => (-1, 1),
        4 => (-2, 1),
        _ => (-2, 2),
    }
}

/// Ramp level relative to the base from the shading terms of one pixel.
fn level_of(kind: u8, k: &KindParams, tone: f32, spec: f32, nz: f32, ry: f32, hi_res: bool, gloss: f32) -> i8 {
    match kind {
        9 => 0,
        8 => {
            // energy: white-hot core facing the viewer, saturated edge
            if nz > 0.80 {
                2
            } else if nz > 0.50 {
                1
            } else if nz > 0.22 {
                0
            } else {
                -1
            }
        }
        _ => {
            let mut l: i8 = if tone < k.deep {
                -2
            } else if tone < k.shadow {
                -1
            } else if tone < k.light {
                0
            } else {
                1
            };
            if k.spec_p > 0.0 && gloss > 0.0 {
                if spec > k.spec_thr {
                    l = 2;
                } else if kind == 3 && spec > k.spec_thr * 0.45 && l < 1 {
                    l += 1;
                }
                // metal: a dark band where the surface reflects the horizon
                if kind == 3 && l >= 0 && l < 2 && ry > -0.30 && ry < -0.02 {
                    l -= 1;
                }
            } else if hi_res && tone > 0.95 {
                l = 2;
            }
            l
        }
    }
}

const BAYER: [f32; 16] = [0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0];

pub fn render(ctx: &Ctx, asset: &Asset, frame: &Frame, stable: Option<&mut Stable>) -> Layers {
    if frame.extras.is_empty() && !frame.fx {
        return render_pass(ctx, asset, frame, stable, Pass::All);
    }
    let mut out = render_pass(ctx, asset, frame, stable, Pass::Body);
    let fx = render_pass(ctx, asset, frame, None, Pass::Fx);
    split_fx(&mut out, &fx);
    out
}

/// Sorts the FX pass's pixels into front and back by depth against the body (larger depth = nearer) and puts body
/// and FX together in `baked`: back where the body leaves the pixel empty, front over everything.
fn split_fx(out: &mut Layers, fx: &Layers) {
    let n = out.w * out.h;
    out.body = out.baked.clone();
    out.fx_front = vec![0; n * 4];
    out.fx_back = vec![0; n * 4];
    for i in 0..n {
        let s = i * 4..i * 4 + 4;
        if fx.baked[i * 4 + 3] == 0 {
            continue;
        }
        let body_here = out.body[i * 4 + 3] > 0;
        if !body_here || fx.depth[i] >= out.depth[i] {
            out.fx_front[s.clone()].copy_from_slice(&fx.baked[s.clone()]);
            out.baked[s.clone()].copy_from_slice(&fx.baked[s]);
        } else {
            out.fx_back[s].copy_from_slice(&fx.baked[i * 4..i * 4 + 4]);
        }
    }
}

fn render_pass(ctx: &Ctx, asset: &Asset, frame: &Frame, stable: Option<&mut Stable>, pass: Pass) -> Layers {
    let st = &ctx.style;
    let res = st.res as usize;
    let px = ctx.px();
    let prof = std::env::var("ZPX_PROF").is_ok();
    let t0 = std::time::Instant::now();
    let mut lap = |name: &str| {
        if prof {
            eprintln!("  {name}: {:.2} ms", t0.elapsed().as_secs_f64() * 1000.0);
        }
    };
    let (scene, marks, nfix) = ctx.compile_pass(asset, frame, pass);
    let (ox, oy) = (ctx.pivot[0] * res as f32, ctx.pivot[1] * res as f32);
    let ao_h = ctx.size * 0.02;
    let tiles = build_tiles(&scene, res, px, ox, oy, px * 2.5 + ao_h * 2.0);
    let view = View { scene: &scene, tiles: &tiles, res, px, ox, oy };
    lap("compile+tiles");
    let ss: usize = if st.ss > 0 {
        st.ss as usize
    } else if res <= 32 {
        5
    } else {
        3
    };
    let full_ss = res <= 40;
    let quincunx = st.ss == 0 && res > 96;
    let cpad = px * (0.8 + st.normal_px * 0.5);
    let mat_at = |o: u32, p: V3| -> u16 {
        let c = &scene.prims[o as usize];
        match &c.region {
            Some(r) if r.holds(c.local(p)) => r.mat,
            _ => c.mat,
        }
    };

    // pass 0: one beam per 4x4 block gives every ray in the block a safe start depth; empty blocks are skipped
    const BS: usize = 4;
    let bw = res.div_ceil(BS);
    let starts: Vec<Option<f32>> = (0..bw * bw)
        .into_par_iter()
        .map(|i| {
            let (bx, by) = (i % bw, i / bw);
            let (u, v) = view.uv((bx * BS) as f32 + BS as f32 * 0.5, (by * BS) as f32 + BS as f32 * 0.5);
            let rad = px * (BS as f32 * 0.7072 + 0.2);
            let mut col = [0u32; 64];
            let nc = view.column(((by * BS) / TS) * tiles.tx + (bx * BS) / TS, u, v, rad + px, &mut col);
            view.beam(&col[..nc], u, v, rad)
        })
        .collect();
    lap("beams");
    // pass 1: one ray through each pixel center
    let centers: Vec<Option<(f32, u32, u16)>> = (0..res * res)
        .into_par_iter()
        .map(|i| {
            let (x, y) = (i % res, i / res);
            let start = starts[(y / BS) * bw + x / BS]?;
            let (u, v) = view.uv(x as f32 + 0.5, y as f32 + 0.5);
            let mut col = [0u32; 64];
            let nc = view.column((y / TS) * tiles.tx + x / TS, u, v, cpad, &mut col);
            view.march(&col[..nc], u, v, start, None).map(|(w, o)| (w, o, mat_at(o, v3(u, v, w))))
        })
        .collect();
    lap("centers");
    // pass 2: sub-samples where the pixel may hold more than one surface; semantic resolve
    let ident = |c: &Option<(f32, u32, u16)>| c.map(|(_, o, m)| (scene.prims[o as usize].part, m));
    let mut buf: Vec<Px> = (0..res * res)
        .into_par_iter()
        .map(|i| {
            let (x, y) = (i % res, i / res);
            let me = &centers[i];
            let mut edge = full_ss;
            // depth range of the surfaces seen by this pixel and its neighbors: sub-sample rays only search there
            let (mut zn, mut zf) = (f32::MIN, f32::MAX);
            {
                for (dx, dy) in [(-1i32, 0i32), (1, 0), (0, -1), (0, 1), (-1, -1), (1, 1), (-1, 1), (1, -1)] {
                    let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                    if nx < 0 || ny < 0 || nx >= res as i32 || ny >= res as i32 {
                        continue;
                    }
                    let o = &centers[ny as usize * res + nx as usize];
                    if let Some(h) = o {
                        zn = zn.max(h.0);
                        zf = zf.min(h.0);
                    }
                    if ident(o) != ident(me) || matches!((o, me), (Some(a), Some(b)) if (a.0 - b.0).abs() > 6.0 * px) {
                        edge = true;
                    }
                }
            }
            if let Some(h) = me {
                zn = zn.max(h.0);
                zf = zf.min(h.0);
            }
            if zn == f32::MIN {
                return EMPTY;
            }
            let mk = |w: f32, o: u32, m: u16, u: f32, v: f32| {
                let c = &scene.prims[o as usize];
                Px { prim: o, mat: m, part: c.part, prio: c.priority, p: v3(u, v, w), ..EMPTY }
            };
            let (cu, cv) = view.uv(x as f32 + 0.5, y as f32 + 0.5);
            let Some(start) = starts[(y / BS) * bw + x / BS] else { return EMPTY };
            let (start, stop) = if full_ss { (start, None) } else { (start.min(zn + 1.5 * px), Some(zf - 2.5 * px)) };
            if !edge {
                return match me {
                    Some((w, o, m)) => mk(*w, *o, *m, cu, cv),
                    None => EMPTY,
                };
            }
            let mut col = [0u32; 64];
            let nc = view.column((y / TS) * tiles.tx + x / TS, cu, cv, cpad, &mut col);
            let col = &col[..nc];
            // (part, material) → score, count, best sample (closest to the pixel center)
            let mut keys: [(u16, u16, f32, u32, f32, Px); 6] = [(0, 0, 0.0, 0, 1e9, EMPTY); 6];
            let mut nk = 0;
            let mut hits = 0u32;
            // sample positions: an ss x ss grid, or center + four (quincunx) at large sprite heights
            let nsamp = if quincunx { 5 } else { ss * ss };
            for si in 0..nsamp {
                {
                    let (fx, fy, center) = if quincunx {
                        [(0.5, 0.5, true), (0.2, 0.3, false), (0.7, 0.2, false), (0.3, 0.8, false), (0.8, 0.7, false)][si]
                    } else {
                        let (sx, sy) = (si % ss, si / ss);
                        ((sx as f32 + 0.5) / ss as f32, (sy as f32 + 0.5) / ss as f32, ss % 2 == 1 && sx == ss / 2 && sy == ss / 2)
                    };
                    let (u, v) = view.uv(x as f32 + fx, y as f32 + fy);
                    let hit = if center { me.map(|(w, o, m)| (w, o, Some(m))) } else { view.march(col, u, v, start, stop).map(|(w, o)| (w, o, None)) };
                    let Some((w, o, m)) = hit else { continue };
                    hits += 1;
                    let m = m.unwrap_or_else(|| mat_at(o, v3(u, v, w)));
                    let c = &scene.prims[o as usize];
                    let dc = (fx - 0.5).abs() + (fy - 0.5).abs();
                    let mut j = 0;
                    while j < nk && !(keys[j].0 == c.part && keys[j].1 == m) {
                        j += 1;
                    }
                    if j == nk {
                        if nk == 6 {
                            continue;
                        }
                        keys[j] = (c.part, m, 0.0, 0, 1e9, EMPTY);
                        nk += 1;
                    }
                    keys[j].2 += 1.0 + 0.6 * c.priority.max(0) as f32;
                    keys[j].3 += 1;
                    if dc < keys[j].4 {
                        keys[j].4 = dc;
                        keys[j].5 = mk(w, o, m, u, v);
                    }
                }
            }
            if nk == 0 {
                return EMPTY;
            }
            let mut b = 0;
            for j in 1..nk {
                if keys[j].2 > keys[b].2 || (keys[j].2 == keys[b].2 && keys[j].5.p.z > keys[b].5.p.z) {
                    b = j;
                }
            }
            let total = nsamp as f32;
            let cov = hits as f32 / total;
            // a pixel is filled at half coverage; a prioritized feature keeps its pixel from a quarter
            if cov >= 0.5 || (keys[b].5.prio > 0 && keys[b].3 as f32 >= total * 0.25) {
                keys[b].5
            } else {
                EMPTY
            }
        })
        .collect();

    if prof {
        eprintln!("  filled {} of {}", buf.iter().filter(|q| q.prim != NONE).count(), res * res);
    }
    lap("resolve");
    // cluster pass A (identity): a single pixel of one part or material inside another takes the surrounding identity
    if st.clean {
        let snap = buf.clone();
        for y in 1..res.saturating_sub(1) {
            for x in 1..res - 1 {
                let i = y * res + x;
                let me = snap[i];
                if me.prim == NONE || me.prio > 0 {
                    continue;
                }
                let ns = [snap[i - 1], snap[i + 1], snap[i - res], snap[i + res]];
                if ns.iter().all(|n| n.prim != NONE && (n.part, n.mat) == (ns[0].part, ns[0].mat)) && (ns[0].part, ns[0].mat) != (me.part, me.mat) {
                    let mut q = ns[0];
                    q.p = v3(me.p.x, me.p.y, (ns[0].p.z + ns[1].p.z + ns[2].p.z + ns[3].p.z) * 0.25);
                    buf[i] = q;
                }
            }
        }
    }

    // pass 3: surface terms per filled pixel
    let light = V3::from(st.light).norm();
    let half = (light + v3(0.0, 0.0, 1.0)).norm();
    let bounce_dir = v3(-light.x * 0.8, -0.55, 0.25).norm();
    let low = res <= 32;
    buf.par_iter_mut().for_each(|q| {
        if q.prim == NONE {
            return;
        }
        let c = &scene.prims[q.prim as usize];
        let m = &ctx.mats[q.mat as usize];
        let mut col = [0u32; 64];
        let (tx_, ty_) = (((q.p.x / px + ox) as usize).min(res - 1) / TS, ((oy - q.p.y / px) as usize).min(res - 1) / TS);
        let nc = view.column(ty_ * tiles.tx + tx_, q.p.x, q.p.y, cpad, &mut col);
        let col = &col[..nc];
        let g = view.grad_in(col, q.p, px * 0.12);
        q.ng = nfix.apply(g).norm();
        // a visible point cannot face away from the viewer; finite differences across a silhouette can say so
        if q.ng.z < 0.02 {
            q.ng = v3(q.ng.x, q.ng.y, 0.02).norm();
        }
        // shading normal: gradient over about a pixel, so sub-pixel relief does not reach the bands,
        // then pulled toward the primitive's center-out direction to shade it as one form
        let mut n = nfix.apply(view.grad_in(col, q.p, px * st.normal_px.max(0.1) * 0.5)).norm();
        let round = (m.round + if low { 0.25 } else { 0.0 }).min(0.7);
        if round > 0.0 {
            n = n.lerp((q.p - c.bc).norm(), round).norm();
        }
        if n.z < 0.02 {
            n = v3(n.x, n.y, 0.02).norm();
        }
        q.n = n;
        let kp = kind_params(m.kind);
        if m.kind >= 8 || !c.shadow {
            q.tone = 1.0;
            return;
        }
        // ambient occlusion from the distance field along the normal
        let mut occ = 0.0;
        let mut wsum = 0.0;
        for (j, hh) in [1.0f32, 2.2, 3.6].iter().enumerate() {
            let h = hh * ao_h;
            let wj = 1.0 / (1.0 + j as f32);
            occ += wj * ((h - view.dist(q.p + q.ng * h)) / h).clamp(0.0, 1.0);
            wsum += wj;
        }
        q.ao = 1.0 - (occ / wsum * st.ao).clamp(0.0, 1.0);
        // cast shadow toward the key light
        let mut sh = 1.0f32;
        if st.shadows && n.dot(light) > -kp.wrap {
            let mut t = px * 1.5 + ao_h * 0.5;
            let maxd = ctx.size * 0.7;
            for _ in 0..18 {
                let d = view.dist(q.p + q.ng * (px * 0.75) + light * t);
                if d < px * 0.05 {
                    sh = 0.0;
                    break;
                }
                sh = sh.min(6.0 * d / t);
                t += d.max(px * 0.75);
                if t > maxd {
                    break;
                }
            }
        }
        let sh = smoothstep(0.25, 0.6, sh);
        let ndl = n.dot(light);
        let lit = ((ndl + kp.wrap) / (1.0 + kp.wrap)).clamp(0.0, 1.0) * sh;
        // occlusion darkens the ambient part only; the cast shadow darkens the direct part only
        q.tone = 0.85 * lit + 0.15 * q.ao.powf(kp.aow);
        q.spec = if kp.spec_p > 0.0 { n.dot(half).max(0.0).powf(kp.spec_p) * sh * m.gloss.min(1.0) } else { 0.0 };
        q.bounce = n.dot(bounce_dir);
    });

    lap("surface");
    // pass 4: ramp level per pixel, with hysteresis against the previous frame's choice on the same surface cell
    let (lo, hi) = level_range(st);
    let margin = 0.045;
    let use_stable = st.stable && stable.as_ref().map(|s| s.prev.len() == res * res).unwrap_or(false) && std::env::var("ZPX_NOHYST").is_err();
    let sref = stable.as_deref();
    buf.par_iter_mut().enumerate().for_each(|(i, q)| {
        if q.prim == NONE {
            return;
        }
        let m = &ctx.mats[q.mat as usize];
        let fixed = scene.prims[q.prim as usize].level;
        if fixed != 127 {
            q.level = fixed;
            return;
        }
        let kp = kind_params(m.kind);
        let ry = 2.0 * q.n.z * q.n.y;
        let mut tone = q.tone;
        if st.dither > 0.0 && m.dither && res >= 48 {
            tone += (BAYER[(i / res % 4) * 4 + i % res % 4] / 16.0 - 0.47) * 0.16 * st.dither;
        }
        let f = |t: f32| level_of(m.kind, &kp, t, q.spec, q.n.z, ry, res >= 96, m.gloss);
        let mut l = f(tone);
        if use_stable && m.kind < 8 {
            // reprojection: where this surface point was on screen in the previous frame, and the band it had there.
            // A point whose tone sits within the margin of a threshold keeps that band, so a band edge stays on
            // its pixels through sub-pixel motion and light changes too small to matter.
            let c = &scene.prims[q.prim as usize];
            let s = sref.unwrap();
            if let Some(pf) = s.prev_fwd.get(&c.uid) {
                let b = pf.apply(c.rest_inv.apply(q.p));
                let (bx, by) = ((b.x / px + ox).floor(), (oy - b.y / px).floor());
                if bx >= 0.0 && by >= 0.0 && (bx as usize) < res && (by as usize) < res {
                    let (ps, pm, pl) = s.prev[by as usize * res + bx as usize];
                    if ps == c.shape + 1 && pm == q.mat && pl != l && (f(tone - margin) == pl || f(tone + margin) == pl) {
                        l = pl;
                    }
                }
            }
        }
        q.base = l;
        // reflected light on the far side of round forms
        if st.rim > 0.0 && res >= 40 && m.kind < 8 && q.bounce > 0.72 && q.n.z < 0.8 {
            if l == -2 || (l == -1 && kp.rim * st.rim >= 1.0) {
                l += 1;
            }
        }
        q.level = l.clamp(lo, hi);
    });

    // landmarks: a feature claims its exact pixel block when the surface under it is visible
    for lm in &marks {
        let cx = lm.c.x / px + ox;
        let cy = oy - lm.c.y / px;
        let (w, h) = (lm.size[0] as i32, lm.size[1] as i32);
        let (x0, y0) = ((cx - w as f32 * 0.5).round() as i32, (cy - h as f32 * 0.5).round() as i32);
        for y in y0..y0 + h {
            for x in x0..x0 + w {
                if x < 0 || y < 0 || x >= res as i32 || y >= res as i32 {
                    continue;
                }
                let q = &mut buf[y as usize * res + x as usize];
                if q.prim == NONE || q.p.z > lm.c.z + lm.reach || q.p.z < lm.c.z - lm.reach {
                    continue;
                }
                q.mat = lm.mat;
                q.part = lm.part;
                q.level = 0;
                q.fixed = true;
                q.prio = 9;
            }
        }
    }

    // cluster pass B (bands): single pixels and one-pixel spurs of a band inside one material take the neighboring band
    if st.clean {
        for _ in 0..2 {
            let snap: Vec<(u16, u16, i8, bool, bool)> = buf.iter().map(|q| (q.part, q.mat, q.level, q.prim != NONE, q.fixed || ctx.mats[q.mat as usize].dither)).collect();
            for y in 0..res {
                for x in 0..res {
                    let i = y * res + x;
                    let me = snap[i];
                    if !me.3 || me.4 {
                        continue;
                    }
                    let mut same = 0;
                    let mut cnt: [(i8, u8); 4] = [(0, 0); 4];
                    let mut nc = 0;
                    let mut own = 0;
                    for (dx, dy) in [(-1i32, 0i32), (1, 0), (0, -1), (0, 1)] {
                        let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                        if nx < 0 || ny < 0 || nx >= res as i32 || ny >= res as i32 {
                            continue;
                        }
                        let o = snap[ny as usize * res + nx as usize];
                        if !o.3 || o.0 != me.0 || o.1 != me.1 {
                            continue;
                        }
                        own += 1;
                        if o.2 == me.2 {
                            same += 1;
                        } else {
                            let mut j = 0;
                            while j < nc && cnt[j].0 != o.2 {
                                j += 1;
                            }
                            if j == nc {
                                cnt[j] = (o.2, 0);
                                nc += 1;
                            }
                            cnt[j].1 += 1;
                        }
                    }
                    // isolated (no neighbor of its band) or a spur (one neighbor of its band, three of another)
                    if own >= 2 && nc >= 1 {
                        let best = cnt[..nc].iter().max_by_key(|c| c.1).unwrap();
                        if (same == 0 && best.1 as i32 >= own - 1) || (same == 1 && best.1 >= 3) {
                            buf[i].level = best.0;
                        }
                    }
                }
            }
        }
    }

    // screen motion of each surface point since the previous frame
    let mut motion: Vec<[f32; 2]> = vec![[0.0, 0.0]; res * res];
    if let Some(s) = stable.as_ref() {
        for (i, q) in buf.iter().enumerate() {
            if q.prim == NONE {
                continue;
            }
            let c = &scene.prims[q.prim as usize];
            if let Some(pf) = s.prev_fwd.get(&c.uid) {
                let before = pf.apply(c.rest_inv.apply(q.p));
                motion[i] = [(q.p.x - before.x) / px, -(q.p.y - before.y) / px];
            }
        }
    }
    // store this frame's band choices
    if let Some(s) = stable {
        s.prev_fwd.clear();
        for c in &scene.prims {
            if c.uid != 0 {
                s.prev_fwd.insert(c.uid, c.rest_inv.inverse());
            }
        }
        s.prev = buf.iter().map(|q| if q.prim != NONE && !q.fixed { (scene.prims[q.prim as usize].shape + 1, q.mat, q.base) } else { (0, 0, 0) }).collect();
    }

    lap("levels+clean");
    // colors
    let n = res * res;
    let mut out = Layers { w: res, h: res, baked: vec![0; n * 4], albedo: vec![0; n * 4], normal: vec![0; n * 4], normal_geo: vec![0; n * 4], depth: vec![0; n], ao: vec![0; n], emission: vec![0; n * 4], material: vec![0; n * 4], motion: vec![0; n * 4], index: vec![255; n], body: vec![], fx_front: vec![], fx_back: vec![] };
    let idx_of = |q: &Px| -> usize {
        let m = &ctx.mats[q.mat as usize];
        (m.base as i32 + q.level as i32).clamp(0, m.ramp.len() as i32 - 1) as usize
    };
    let put = |v: &mut Vec<u8>, i: usize, c: Rgb| {
        v[i * 4] = c[0];
        v[i * 4 + 1] = c[1];
        v[i * 4 + 2] = c[2];
        v[i * 4 + 3] = 255;
    };
    let enc = |n: V3| -> Rgb { [((n.x * 0.5 + 0.5) * 255.0).round() as u8, ((n.y * 0.5 + 0.5) * 255.0).round() as u8, ((n.z * 0.5 + 0.5) * 255.0).round() as u8] };
    let depth16 = |w: f32| -> u16 { ((0.5 + w / ctx.size).clamp(0.0, 1.0) * 65535.0).round() as u16 };
    let mut color: Vec<Option<Rgb>> = vec![None; n];
    for i in 0..n {
        let q = &buf[i];
        if q.prim == NONE {
            continue;
        }
        let m = &ctx.mats[q.mat as usize];
        let k = idx_of(q);
        color[i] = Some(m.ramp[k]);
        out.index[i] = k as u8;
    }

    // inner lines: where two surfaces overlap in depth and their colors do not separate them
    let inner = st.inner_lines != "off" && res >= 24;
    if inner {
        let force = st.inner_lines == "on";
        let mut lines = Vec::new();
        for y in 0..res {
            for x in 0..res {
                let i = y * res + x;
                let a = &buf[i];
                if a.prim == NONE || a.fixed {
                    continue;
                }
                for j in [if x > 0 { i - 1 } else { i }, if x + 1 < res { i + 1 } else { i }, if y > 0 { i - res } else { i }, if y + 1 < res { i + res } else { i }] {
                    let b = &buf[j];
                    if j == i || b.prim == NONE || b.fixed {
                        continue;
                    }
                    let gap = (b.p.z - a.p.z) / px;
                    // the line goes on the surface that is behind
                    let diff_part = a.part != b.part;
                    if (diff_part && gap > 0.8) || (!diff_part && gap > 3.0 && res >= 48) {
                        let close = dist2(color[i].unwrap(), color[j].unwrap()).sqrt() < 0.10;
                        if force || close || (gap > 5.0 && res >= 64 && ctx.mats[a.mat as usize].kind < 8) {
                            lines.push(i);
                            break;
                        }
                    }
                }
            }
        }
        for i in lines {
            buf[i].line = 2;
            let m = &ctx.mats[buf[i].mat as usize];
            // one ramp step down where there is one, else the material's outline color
            let k = out.index[i] as usize;
            color[i] = Some(if k >= 2 { m.ramp[k - 2] } else if k == 1 { m.ramp[0] } else { m.outline });
        }
    }

    for i in 0..n {
        let q = &buf[i];
        if q.prim == NONE {
            continue;
        }
        let m = &ctx.mats[q.mat as usize];
        put(&mut out.baked, i, color[i].unwrap());
        put(&mut out.albedo, i, m.ramp[m.base]);
        put(&mut out.normal, i, enc(q.n));
        put(&mut out.normal_geo, i, enc(q.ng));
        out.depth[i] = depth16(q.p.z);
        out.ao[i] = (q.ao * 255.0).round() as u8;
        if m.emission > 0.0 {
            let c = color[i].unwrap();
            let e = m.emission.min(1.0);
            put(&mut out.emission, i, [(c[0] as f32 * e) as u8, (c[1] as f32 * e) as u8, (c[2] as f32 * e) as u8]);
        } else {
            put(&mut out.emission, i, [0, 0, 0]);
        }
        let unlit = m.kind >= 8 || q.fixed;
        out.material[i * 4] = q.mat as u8;
        out.material[i * 4 + 1] = (m.gloss.clamp(0.0, 1.0) * 255.0) as u8;
        out.material[i * 4 + 2] = q.line | if unlit { 4 } else { 0 };
        out.material[i * 4 + 3] = 255;
        out.motion[i * 4] = (127.5 + motion[i][0] * 8.0).clamp(0.0, 255.0).round() as u8;
        out.motion[i * 4 + 1] = (127.5 + motion[i][1] * 8.0).clamp(0.0, 255.0).round() as u8;
        out.motion[i * 4 + 3] = 255;
    }

    // outline: empty pixels that touch the sprite; color from the owner's ramp, lighter where the owner is lit
    if st.outline == "outer" || st.outline == "inner" {
        let dark = parse_hex(&st.outline_dark);
        let innerm = st.outline == "inner";
        let mut add: Vec<(usize, usize)> = Vec::new();
        for y in 0..res {
            for x in 0..res {
                let i = y * res + x;
                let filled = buf[i].prim != NONE;
                if filled != innerm {
                    continue;
                }
                let mut owner: Option<usize> = None;
                let mut touch = false;
                for (dx, dy) in [(-1i32, 0i32), (1, 0), (0, -1), (0, 1)] {
                    let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                    let inside = nx >= 0 && ny >= 0 && nx < res as i32 && ny < res as i32;
                    let j = if inside { ny as usize * res + nx as usize } else { i };
                    let nf = inside && buf[j].prim != NONE;
                    if innerm {
                        if !nf {
                            touch = true;
                        }
                    } else if nf && owner.map(|o| buf[j].p.z > buf[o].p.z).unwrap_or(true) {
                        owner = Some(j);
                    }
                }
                if innerm {
                    if touch && !buf[i].fixed {
                        add.push((i, i));
                    }
                } else if let Some(o) = owner {
                    add.push((i, o));
                }
            }
        }
        for (i, o) in add {
            let q = buf[o];
            let m = &ctx.mats[q.mat as usize];
            if m.kind == 8 && !innerm {
                // energy has no dark contour: its edge is its own darkest ramp color
                continue;
            }
            let k = out.index[o] as usize;
            let c = match st.outline_color.as_str() {
                "dark" => dark,
                "ramp" => m.outline,
                // selective outline: lit edges take a ramp color two steps under the surface, the rest the dark contour
                _ => {
                    if q.level >= 1 && k >= 2 && q.line == 0 {
                        m.ramp[k - 2]
                    } else if q.level >= 0 && q.line == 0 && k >= 2 && q.n.dot(light) > 0.35 {
                        m.ramp[0]
                    } else {
                        m.outline
                    }
                }
            };
            put(&mut out.baked, i, c);
            put(&mut out.albedo, i, m.outline);
            put(&mut out.normal, i, enc(q.n));
            put(&mut out.normal_geo, i, enc(q.ng));
            out.depth[i] = depth16(q.p.z);
            out.ao[i] = (q.ao * 255.0).round() as u8;
            put(&mut out.emission, i, [0, 0, 0]);
            out.material[i * 4] = q.mat as u8;
            out.material[i * 4 + 1] = 0;
            out.material[i * 4 + 2] = 1;
            out.material[i * 4 + 3] = 255;
            out.index[i] = 254;
        }
    }
    lap("total");
    out
}
