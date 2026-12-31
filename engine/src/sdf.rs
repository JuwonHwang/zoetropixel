// Implicit-surface scene: primitives, operators, surface patterns, and the per-frame compiled scene
// evaluated in camera space (u right, v up, w toward the viewer).
use crate::math::*;
use crate::spec::{Op, Prim};
use std::sync::Arc;

/// Closed 2D outline with its signed distance sampled once on a grid (bilinear lookup inside the grid).
#[derive(Debug)]
pub struct Poly {
    pub pts: Vec<[f32; 2]>,
    lo: [f32; 2],
    inv: f32,
    n: usize,
    grid: Vec<f32>,
}
impl Poly {
    pub fn new(pts: Vec<[f32; 2]>) -> Poly {
        let (mut lx, mut hx, mut ly, mut hy) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
        for q in &pts {
            lx = lx.min(q[0]);
            hx = hx.max(q[0]);
            ly = ly.min(q[1]);
            hy = hy.max(q[1]);
        }
        let n = 128usize;
        let side = (hx - lx).max(hy - ly).max(1e-4) * 1.3;
        let lo = [(lx + hx) * 0.5 - side * 0.5, (ly + hy) * 0.5 - side * 0.5];
        let cell = side / (n - 1) as f32;
        let mut grid = vec![0.0; n * n];
        for y in 0..n {
            for x in 0..n {
                grid[y * n + x] = polygon([lo[0] + x as f32 * cell, lo[1] + y as f32 * cell], &pts);
            }
        }
        Poly { pts, lo, inv: 1.0 / cell, n, grid }
    }
    #[inline]
    pub fn dist(&self, p: [f32; 2]) -> f32 {
        let (fx, fy) = ((p[0] - self.lo[0]) * self.inv, (p[1] - self.lo[1]) * self.inv);
        let m = (self.n - 1) as f32;
        if fx < 0.0 || fy < 0.0 || fx >= m || fy >= m {
            return polygon(p, &self.pts);
        }
        let (x, y) = (fx as usize, fy as usize);
        let (tx, ty) = (fx - x as f32, fy - y as f32);
        let g = &self.grid;
        let i = y * self.n + x;
        mix(mix(g[i], g[i + 1], tx), mix(g[i + self.n], g[i + self.n + 1], tx), ty)
    }
}

#[derive(Clone, Debug)]
pub enum Kind {
    Sphere(f32),
    Ellipsoid(V3),
    Box(V3, f32),
    Capsule(V3, V3, f32, f32),
    Cone(f32, f32, f32, f32),
    Torus(f32, f32),
    Bezier(V3, V3, V3, f32, f32),
    /// Triangle a, b, c with thickness radius (effect ribbons).
    Tri(V3, V3, V3, f32),
    Lathe(Arc<Poly>, f32, f32),
    Extrude(Arc<Poly>, f32, f32, f32),
}

fn catmull(p: &[[f32; 2]], closed: bool, n: u32) -> Vec<[f32; 2]> {
    if n == 0 || p.len() < 3 {
        return p.to_vec();
    }
    let len = p.len() as i32;
    let at = |i: i32| -> [f32; 2] {
        if closed {
            p[i.rem_euclid(len) as usize]
        } else {
            p[i.clamp(0, len - 1) as usize]
        }
    };
    let segs = if closed { len } else { len - 1 };
    let mut out = Vec::new();
    for i in 0..segs {
        let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        for j in 0..n {
            let t = j as f32 / n as f32;
            let (t2, t3) = (t * t, t * t * t);
            let f = |k: usize| 0.5 * ((2.0 * b[k]) + (-a[k] + c[k]) * t + (2.0 * a[k] - 5.0 * b[k] + 4.0 * c[k] - d[k]) * t2 + (-a[k] + 3.0 * b[k] - 3.0 * c[k] + d[k]) * t3);
            out.push([f(0), f(1)]);
        }
    }
    if !closed {
        out.push(p[p.len() - 1]);
    }
    out
}

impl Kind {
    pub fn from(p: &Prim) -> Kind {
        match p {
            Prim::Sphere { r } => Kind::Sphere(*r),
            Prim::Ellipsoid { r } => Kind::Ellipsoid(V3::from(*r)),
            Prim::Box { size, round } => Kind::Box(V3::from(*size), *round),
            Prim::Capsule { a, b, ra, rb } => Kind::Capsule(V3::from(*a), V3::from(*b), *ra, rb.unwrap_or(*ra)),
            Prim::Cone { h, r1, r2, round } => Kind::Cone(*h * 0.5, *r1, *r2, *round),
            Prim::Torus { r, tube } => Kind::Torus(*r, *tube),
            Prim::Bezier { a, b, c, ra, rb } => Kind::Bezier(V3::from(*a), V3::from(*b), V3::from(*c), *ra, rb.unwrap_or(*ra)),
            Prim::Lathe { profile, round, smooth, depth_ratio } => {
                let mut pts = catmull(profile, false, *smooth);
                // mirrored across the axis so the polygon is closed and symmetric
                let mut back: Vec<[f32; 2]> = pts.iter().rev().map(|q| [-q[0], q[1]]).collect();
                pts.append(&mut back);
                Kind::Lathe(Arc::new(Poly::new(pts)), *round, *depth_ratio)
            }
            Prim::Extrude { points, depth, round, bevel, smooth } => Kind::Extrude(Arc::new(Poly::new(catmull(points, true, *smooth))), *depth, *round, *bevel),
        }
    }
    /// Local bounding sphere (center, radius).
    pub fn bound(&self) -> (V3, f32) {
        match self {
            Kind::Sphere(r) => (V3::ZERO, *r),
            Kind::Ellipsoid(r) => (V3::ZERO, r.maxc()),
            Kind::Box(h, _) => (V3::ZERO, h.len()),
            Kind::Capsule(a, b, ra, rb) => ((*a + *b) * 0.5, (*a - *b).len() * 0.5 + ra.max(*rb)),
            Kind::Cone(h, r1, r2, round) => (V3::ZERO, (h * h + r1.max(*r2).powi(2)).sqrt() + round),
            Kind::Torus(r, t) => (V3::ZERO, r + t),
            Kind::Bezier(a, b, c, ra, rb) => {
                let m = (*a + *b + *c) * (1.0 / 3.0);
                (m, (*a - m).len().max((*b - m).len()).max((*c - m).len()) + ra.max(*rb))
            }
            Kind::Tri(a, b, c, r) => {
                let m = (*a + *b + *c) * (1.0 / 3.0);
                (m, (*a - m).len().max((*b - m).len()).max((*c - m).len()) + r)
            }
            Kind::Lathe(p, round, ratio) => {
                let (mut lo, mut hi, mut r) = (f32::MAX, f32::MIN, 0f32);
                for q in &p.pts {
                    lo = lo.min(q[1]);
                    hi = hi.max(q[1]);
                    r = r.max(q[0].abs());
                }
                r *= ratio.max(1.0);
                let c = (lo + hi) * 0.5;
                (v3(0.0, c, 0.0), (((hi - lo) * 0.5).powi(2) + r * r).sqrt() + round)
            }
            Kind::Extrude(p, d, round, _) => {
                let (mut lx, mut hx, mut ly, mut hy) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
                for q in &p.pts {
                    lx = lx.min(q[0]);
                    hx = hx.max(q[0]);
                    ly = ly.min(q[1]);
                    hy = hy.max(q[1]);
                }
                (v3((lx + hx) * 0.5, (ly + hy) * 0.5, 0.0), (((hx - lx) * 0.5).powi(2) + ((hy - ly) * 0.5).powi(2) + d * d).sqrt() + round)
            }
        }
    }
    /// Smallest half-thickness (for the pixel thickness floor).
    pub fn thin(&self) -> f32 {
        match self {
            Kind::Sphere(r) => *r,
            Kind::Ellipsoid(r) => r.x.min(r.y).min(r.z),
            Kind::Box(h, _) => h.x.min(h.y).min(h.z),
            Kind::Capsule(_, _, ra, rb) => (ra + rb) * 0.5,
            Kind::Cone(h, r1, r2, _) => h.min((r1 + r2) * 0.5),
            Kind::Torus(_, t) => *t,
            Kind::Bezier(_, _, _, ra, rb) => (ra + rb) * 0.5,
            Kind::Lathe(..) => 1e9,
            Kind::Tri(_, _, _, r) => *r,
            Kind::Extrude(_, d, round, _) => d + round,
        }
    }
    pub fn dist(&self, p: V3) -> f32 {
        match self {
            Kind::Sphere(r) => p.len() - r,
            Kind::Ellipsoid(r) => {
                let k0 = v3(p.x / r.x, p.y / r.y, p.z / r.z).len();
                let k1 = v3(p.x / (r.x * r.x), p.y / (r.y * r.y), p.z / (r.z * r.z)).len();
                if k1 < 1e-9 {
                    -r.x.min(r.y).min(r.z)
                } else {
                    k0 * (k0 - 1.0) / k1
                }
            }
            Kind::Box(h, round) => {
                let q = p.abs() - *h + v3(*round, *round, *round);
                q.max(V3::ZERO).len() + q.maxc().min(0.0) - round
            }
            Kind::Capsule(a, b, r1, r2) => round_cone(p, *a, *b, *r1, *r2),
            Kind::Cone(h, r1, r2, round) => {
                let q = [(p.x * p.x + p.z * p.z).sqrt(), p.y];
                let k1 = [*r2, *h];
                let k2 = [r2 - r1, 2.0 * h];
                let ca = [q[0] - q[0].min(if q[1] < 0.0 { *r1 } else { *r2 }), q[1].abs() - h];
                let t = (((k1[0] - q[0]) * k2[0] + (k1[1] - q[1]) * k2[1]) / (k2[0] * k2[0] + k2[1] * k2[1])).clamp(0.0, 1.0);
                let cb = [q[0] - k1[0] + k2[0] * t, q[1] - k1[1] + k2[1] * t];
                let s = if cb[0] < 0.0 && ca[1] < 0.0 { -1.0 } else { 1.0 };
                s * (ca[0] * ca[0] + ca[1] * ca[1]).min(cb[0] * cb[0] + cb[1] * cb[1]).sqrt() - round
            }
            Kind::Torus(r, t) => {
                let q = (p.x * p.x + p.z * p.z).sqrt() - r;
                (q * q + p.y * p.y).sqrt() - t
            }
            Kind::Bezier(a, b, c, ra, rb) => {
                let (d, t) = bezier(p, *a, *b, *c);
                d - mix(*ra, *rb, t)
            }
            Kind::Tri(a, b, c, r) => {
                let (ba, pa, cb, pb, ac, pc) = (*b - *a, p - *a, *c - *b, p - *b, *a - *c, p - *c);
                let nor = ba.cross(ac);
                let edge = |e: V3, q: V3| {
                    let v = e * (e.dot(q) / e.dot(e).max(1e-12)).clamp(0.0, 1.0) - q;
                    v.dot(v)
                };
                // a triangle with no area is its longest edge: the inside test has no meaning there
                let outside = nor.dot(nor) < 1e-12 || ba.cross(nor).dot(pa).signum() + cb.cross(nor).dot(pb).signum() + ac.cross(nor).dot(pc).signum() < 2.0;
                let d2 = if outside { edge(ba, pa).min(edge(cb, pb)).min(edge(ac, pc)) } else { nor.dot(pa).powi(2) / nor.dot(nor).max(1e-12) };
                d2.sqrt() - r
            }
            Kind::Lathe(pts, round, ratio) => {
                let z = p.z / ratio;
                pts.dist([(p.x * p.x + z * z).sqrt(), p.y]) * ratio.min(1.0) - round
            }
            Kind::Extrude(pts, depth, round, bevel) => {
                let d2 = pts.dist([p.x, p.y]);
                let h = if *bevel > 0.0 { depth * (0.12 + 0.88 * (-d2 / bevel).clamp(0.0, 1.0)) } else { *depth };
                let w = p.z.abs() - h;
                d2.max(w).min(0.0) + (d2.max(0.0).powi(2) + w.max(0.0).powi(2)).sqrt() - round
            }
        }
    }
}

fn round_cone(p: V3, a: V3, b: V3, r1: f32, r2: f32) -> f32 {
    let ba = b - a;
    let l2 = ba.dot(ba);
    if l2 < 1e-10 {
        return (p - a).len() - r1.max(r2);
    }
    let rr = r1 - r2;
    let a2 = l2 - rr * rr;
    if a2 <= 0.0 {
        // one end sphere contains the other
        return ((p - a).len() - r1).min((p - b).len() - r2);
    }
    let il2 = 1.0 / l2;
    let pa = p - a;
    let y = pa.dot(ba);
    let z = y - l2;
    let xv = pa * l2 - ba * y;
    let x2 = xv.dot(xv);
    let y2 = y * y * l2;
    let z2 = z * z * l2;
    let k = rr.signum() * rr * rr * x2;
    if z.signum() * a2 * z2 > k {
        return (x2 + z2).sqrt() * il2 - r2;
    }
    if y.signum() * a2 * y2 < k {
        return (x2 + y2).sqrt() * il2 - r1;
    }
    ((x2 * a2 * il2).sqrt() + y * rr) * il2 - r1
}

/// Distance to a quadratic Bezier and the parameter of the closest point.
fn bezier(pos: V3, pa: V3, pb: V3, pc: V3) -> (f32, f32) {
    let a = pb - pa;
    let b = pa - pb * 2.0 + pc;
    let bb = b.dot(b);
    if bb < 1e-8 {
        let ac = pc - pa;
        let t = ((pos - pa).dot(ac) / ac.dot(ac).max(1e-12)).clamp(0.0, 1.0);
        return ((pos - (pa + ac * t)).len(), t);
    }
    let c = a * 2.0;
    let d = pa - pos;
    let kk = 1.0 / bb;
    let kx = kk * a.dot(b);
    let ky = kk * (2.0 * a.dot(a) + d.dot(b)) / 3.0;
    let kz = kk * d.dot(a);
    let p = ky - kx * kx;
    let p3 = p * p * p;
    let q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
    let h = q * q + 4.0 * p3;
    let at = |t: f32| -> f32 {
        let v = d + (c + b * t) * t;
        v.dot(v)
    };
    if h >= 0.0 {
        let h = h.sqrt();
        let x = [(h - q) / 2.0, (-h - q) / 2.0];
        let uv = [x[0].signum() * x[0].abs().cbrt(), x[1].signum() * x[1].abs().cbrt()];
        let t = (uv[0] + uv[1] - kx).clamp(0.0, 1.0);
        (at(t).sqrt(), t)
    } else {
        let z = (-p).sqrt();
        let v = (q / (p * z * 2.0)).clamp(-1.0, 1.0).acos() / 3.0;
        let m = v.cos();
        let n = v.sin() * 1.732050808;
        let t0 = ((m + m) * z - kx).clamp(0.0, 1.0);
        let t1 = ((-n - m) * z - kx).clamp(0.0, 1.0);
        let (d0, d1) = (at(t0), at(t1));
        if d0 < d1 {
            (d0.sqrt(), t0)
        } else {
            (d1.sqrt(), t1)
        }
    }
}

/// Signed distance to a closed 2D polygon (negative inside).
fn polygon(p: [f32; 2], v: &[[f32; 2]]) -> f32 {
    let n = v.len();
    if n < 3 {
        return 1e9;
    }
    let mut d = (p[0] - v[0][0]).powi(2) + (p[1] - v[0][1]).powi(2);
    let mut s = 1.0f32;
    let mut j = n - 1;
    for i in 0..n {
        let e = [v[j][0] - v[i][0], v[j][1] - v[i][1]];
        let w = [p[0] - v[i][0], p[1] - v[i][1]];
        let t = ((w[0] * e[0] + w[1] * e[1]) / (e[0] * e[0] + e[1] * e[1]).max(1e-12)).clamp(0.0, 1.0);
        let b = [w[0] - e[0] * t, w[1] - e[1] * t];
        d = d.min(b[0] * b[0] + b[1] * b[1]);
        let c = [p[1] >= v[i][1], p[1] < v[j][1], e[0] * w[1] > e[1] * w[0]];
        if (c[0] && c[1] && c[2]) || (!c[0] && !c[1] && !c[2]) {
            s = -s;
        }
        j = i;
    }
    s * d.sqrt()
}

#[derive(Clone, Debug)]
pub struct CPattern {
    pub kind: u8, // 0 scales, 1 plates, 2 fur, 3 noise, 4 ridges
    pub size: f32,
    pub amp: f32,
    pub axis: V3,
    pub e1: V3,
    pub e2: V3,
    pub rc: f32,
}
impl CPattern {
    pub fn disp(&self, q: V3) -> f32 {
        let a = q.dot(self.axis) / self.size;
        match self.kind {
            0 => {
                let row = a.floor();
                let ang = q.dot(self.e2).atan2(q.dot(self.e1)) * self.rc / self.size + if (row as i32) & 1 == 0 { 0.0 } else { 0.5 };
                let fa = a - row;
                let fb = (ang - ang.floor() - 0.5).abs() * 2.0;
                -self.amp * (1.0 - fa) * (1.0 - fb * fb)
            }
            1 => -self.amp * (1.0 - (a - a.floor())),
            2 => {
                let a2 = a + vnoise(q * (2.0 / self.size)) * 1.5;
                -self.amp * (1.0 - (a2 - a2.floor()))
            }
            3 => -self.amp * (vnoise(q * (1.0 / self.size)) - 0.5) * 2.0,
            _ => -self.amp * (0.5 + 0.5 * (a * std::f32::consts::TAU).cos()),
        }
    }
}

#[derive(Clone, Debug)]
pub struct CRegion {
    pub kind: u8, // 0 stripes, 1 spots, 2 above, 3 below, 4 noise
    pub size: f32,
    pub offset: f32,
    pub axis: V3,
    pub thr: f32,
    pub mat: u16,
}
impl CRegion {
    pub fn holds(&self, q: V3) -> bool {
        let a = q.dot(self.axis);
        match self.kind {
            0 => {
                let f = a / self.size + self.offset;
                f - f.floor() < self.thr
            }
            1 => {
                // one round spot per lattice cell, jittered
                let g = q * (1.0 / self.size);
                let (cx, cy, cz) = (g.x.floor(), g.y.floor(), g.z.floor());
                let j = v3(hash3(cx as i32, cy as i32, cz as i32), hash3(cy as i32, cz as i32, cx as i32), hash3(cz as i32, cx as i32, cy as i32)) * 0.5 + v3(0.25, 0.25, 0.25);
                (g - v3(cx, cy, cz) - j).len() < self.thr
            }
            2 => a > self.offset,
            3 => a < self.offset,
            _ => vnoise(q * (1.0 / self.size)) > self.thr,
        }
    }
}

#[derive(Clone, Debug)]
pub struct CPrim {
    /// Camera space → primitive-local.
    pub inv: Aff,
    /// Camera space → rest model space of the bone (stable surface coordinates).
    pub rest_inv: Aff,
    pub corr: f32,
    pub kind: Kind,
    pub bc: V3,
    pub br: f32,
    pub group: u16,
    pub op: Op,
    pub k: f32,
    pub mat: u16,
    pub part: u16,
    pub priority: i32,
    pub inflate: f32,
    pub pattern: Option<CPattern>,
    pub region: Option<CRegion>,
    pub bend: f32,
    pub twist: f32,
    pub shape: u32,
    pub shadow: bool,
    /// Fixed ramp level (127 = shaded normally).
    pub level: i8,
    /// Identity of the instance across frames (0 = none).
    pub uid: u32,
}
impl CPrim {
    #[inline]
    pub fn local(&self, p: V3) -> V3 {
        let mut q = self.inv.apply(p);
        if self.twist != 0.0 {
            let (s, c) = (q.y * self.twist * RAD).sin_cos();
            q = v3(c * q.x - s * q.z, q.y, s * q.x + c * q.z);
        }
        if self.bend != 0.0 {
            let (s, c) = (q.y * self.bend * RAD).sin_cos();
            q = v3(c * q.x - s * q.y, s * q.x + c * q.y, q.z);
        }
        q
    }
    #[inline]
    pub fn dist(&self, p: V3) -> f32 {
        let q = self.local(p);
        let mut d = self.kind.dist(q);
        if let Some(pt) = &self.pattern {
            // displacement fades out away from the surface so far-field distances stay valid
            if d < pt.amp * 3.0 {
                d += pt.disp(q);
            }
        }
        d * self.corr - self.inflate
    }
}

#[inline]
fn smin(a: f32, b: f32, k: f32) -> f32 {
    if k <= 0.0 {
        return a.min(b);
    }
    let h = (k - (a - b).abs()).max(0.0) / k;
    a.min(b) - h * h * k * 0.25
}

pub struct Scene {
    pub prims: Vec<CPrim>,
}
pub const NONE: u32 = u32::MAX;

impl Scene {
    /// Distance at camera-space point p over the candidate primitives (ordered by group), and the primitive
    /// that owns the surface there.
    #[inline]
    pub fn eval(&self, p: V3, list: &[u32]) -> (f32, u32) {
        let mut total = 1e9f32;
        let mut owner = NONE;
        let mut g = u16::MAX;
        let mut dg = 1e9f32;
        let mut best = 1e9f32;
        let mut gown = NONE;
        for &i in list {
            let c = &self.prims[i as usize];
            if c.group != g {
                if dg < total {
                    total = dg;
                    owner = gown;
                }
                g = c.group;
                dg = 1e9;
                best = 1e9;
                gown = NONE;
            }
            let dv = p - c.bc;
            let d2 = dv.dot(dv);
            match c.op {
                Op::Add => {
                    let reach = dg.min(total) + c.k + c.br;
                    if reach > 0.0 && d2 > reach * reach {
                        continue;
                    }
                    let d = c.dist(p);
                    if d < best {
                        best = d;
                        gown = i;
                    }
                    dg = smin(dg, d, c.k);
                }
                Op::Sub => {
                    let reach = (-dg).max(0.0) + c.k + c.br;
                    if d2 > reach * reach {
                        continue;
                    }
                    let d = c.dist(p);
                    dg = -smin(-dg, d, c.k);
                }
                Op::Int => {
                    let d = c.dist(p);
                    dg = -smin(-dg, -d, c.k);
                }
            }
        }
        if dg < total {
            total = dg;
            owner = gown;
        }
        (total, owner)
    }
}
