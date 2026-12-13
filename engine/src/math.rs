// Small own math: vectors, 3x3 matrices, affine transforms. No external math crate.
use std::ops::{Add, Mul, Neg, Sub};

pub const RAD: f32 = std::f32::consts::PI / 180.0;

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct V3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}
pub const fn v3(x: f32, y: f32, z: f32) -> V3 {
    V3 { x, y, z }
}
impl V3 {
    pub const ZERO: V3 = v3(0.0, 0.0, 0.0);
    pub fn from(a: [f32; 3]) -> V3 {
        v3(a[0], a[1], a[2])
    }
    pub fn arr(self) -> [f32; 3] {
        [self.x, self.y, self.z]
    }
    pub fn dot(self, o: V3) -> f32 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }
    pub fn cross(self, o: V3) -> V3 {
        v3(self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x)
    }
    pub fn len(self) -> f32 {
        self.dot(self).sqrt()
    }
    pub fn norm(self) -> V3 {
        let l = self.len();
        if l > 1e-12 {
            self * (1.0 / l)
        } else {
            v3(0.0, 0.0, 1.0)
        }
    }
    pub fn lerp(self, o: V3, t: f32) -> V3 {
        self + (o - self) * t
    }
    pub fn mulv(self, o: V3) -> V3 {
        v3(self.x * o.x, self.y * o.y, self.z * o.z)
    }
    pub fn abs(self) -> V3 {
        v3(self.x.abs(), self.y.abs(), self.z.abs())
    }
    pub fn max(self, o: V3) -> V3 {
        v3(self.x.max(o.x), self.y.max(o.y), self.z.max(o.z))
    }
    pub fn maxc(self) -> f32 {
        self.x.max(self.y).max(self.z)
    }
}
impl Add for V3 {
    type Output = V3;
    fn add(self, o: V3) -> V3 {
        v3(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}
impl Sub for V3 {
    type Output = V3;
    fn sub(self, o: V3) -> V3 {
        v3(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}
impl Mul<f32> for V3 {
    type Output = V3;
    fn mul(self, s: f32) -> V3 {
        v3(self.x * s, self.y * s, self.z * s)
    }
}
impl Neg for V3 {
    type Output = V3;
    fn neg(self) -> V3 {
        v3(-self.x, -self.y, -self.z)
    }
}

/// Row-major 3x3 matrix.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct M3(pub [f32; 9]);
impl M3 {
    pub const ID: M3 = M3([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);
    pub fn rx(d: f32) -> M3 {
        let (s, c) = (d * RAD).sin_cos();
        M3([1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c])
    }
    pub fn ry(d: f32) -> M3 {
        let (s, c) = (d * RAD).sin_cos();
        M3([c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c])
    }
    pub fn rz(d: f32) -> M3 {
        let (s, c) = (d * RAD).sin_cos();
        M3([c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0])
    }
    /// Euler degrees, applied Z first, then Y, then X (same order as the app's voxel models).
    pub fn euler(r: [f32; 3]) -> M3 {
        M3::rx(r[0]).mul(M3::ry(r[1])).mul(M3::rz(r[2]))
    }
    pub fn scale(s: V3) -> M3 {
        M3([s.x, 0.0, 0.0, 0.0, s.y, 0.0, 0.0, 0.0, s.z])
    }
    pub fn mul(self, o: M3) -> M3 {
        let (a, b) = (self.0, o.0);
        let mut m = [0.0; 9];
        for r in 0..3 {
            for c in 0..3 {
                m[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
            }
        }
        M3(m)
    }
    pub fn apply(self, p: V3) -> V3 {
        let m = self.0;
        v3(m[0] * p.x + m[1] * p.y + m[2] * p.z, m[3] * p.x + m[4] * p.y + m[5] * p.z, m[6] * p.x + m[7] * p.y + m[8] * p.z)
    }
    pub fn transpose(self) -> M3 {
        let m = self.0;
        M3([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])
    }
    pub fn det(self) -> f32 {
        let m = self.0;
        m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
    }
    pub fn inverse(self) -> M3 {
        let m = self.0;
        let d = self.det();
        let i = if d.abs() < 1e-20 { 0.0 } else { 1.0 / d };
        M3([
            (m[4] * m[8] - m[5] * m[7]) * i,
            (m[2] * m[7] - m[1] * m[8]) * i,
            (m[1] * m[5] - m[2] * m[4]) * i,
            (m[5] * m[6] - m[3] * m[8]) * i,
            (m[0] * m[8] - m[2] * m[6]) * i,
            (m[2] * m[3] - m[0] * m[5]) * i,
            (m[3] * m[7] - m[4] * m[6]) * i,
            (m[1] * m[6] - m[0] * m[7]) * i,
            (m[0] * m[4] - m[1] * m[3]) * i,
        ])
    }
    /// Rotation by `ang` radians about unit axis `a`.
    pub fn axis_angle(a: V3, ang: f32) -> M3 {
        let (s, c) = ang.sin_cos();
        let t = 1.0 - c;
        M3([
            t * a.x * a.x + c,
            t * a.x * a.y - s * a.z,
            t * a.x * a.z + s * a.y,
            t * a.x * a.y + s * a.z,
            t * a.y * a.y + c,
            t * a.y * a.z - s * a.x,
            t * a.x * a.z - s * a.y,
            t * a.y * a.z + s * a.x,
            t * a.z * a.z + c,
        ])
    }
    /// Shortest rotation taking direction `a` to direction `b`.
    pub fn from_to(a: V3, b: V3) -> M3 {
        let (a, b) = (a.norm(), b.norm());
        let c = a.dot(b).clamp(-1.0, 1.0);
        let ax = a.cross(b);
        if ax.len() < 1e-6 {
            if c > 0.0 {
                return M3::ID;
            }
            let o = if a.x.abs() < 0.9 { v3(1.0, 0.0, 0.0) } else { v3(0.0, 1.0, 0.0) };
            return M3::axis_angle(a.cross(o).norm(), std::f32::consts::PI);
        }
        M3::axis_angle(ax.norm(), c.acos())
    }
    /// Smallest singular-value estimate (for distance correction under non-uniform scale).
    pub fn min_scale(self) -> f32 {
        let t = self.transpose();
        let c = [t.apply(v3(1.0, 0.0, 0.0)).len(), t.apply(v3(0.0, 1.0, 0.0)).len(), t.apply(v3(0.0, 0.0, 1.0)).len()];
        // rows of self = columns of transpose; use column lengths of self as the scale estimate
        let _ = c;
        let m = self.0;
        let cx = (m[0] * m[0] + m[3] * m[3] + m[6] * m[6]).sqrt();
        let cy = (m[1] * m[1] + m[4] * m[4] + m[7] * m[7]).sqrt();
        let cz = (m[2] * m[2] + m[5] * m[5] + m[8] * m[8]).sqrt();
        cx.min(cy).min(cz)
    }
}

/// Affine transform p' = r * p + t.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Aff {
    pub r: M3,
    pub t: V3,
}
impl Aff {
    pub const ID: Aff = Aff { r: M3::ID, t: V3::ZERO };
    pub fn translate(t: V3) -> Aff {
        Aff { r: M3::ID, t }
    }
    pub fn rot(r: M3) -> Aff {
        Aff { r, t: V3::ZERO }
    }
    /// Linear map `r` applied about the fixed point `c`.
    pub fn about(c: V3, r: M3) -> Aff {
        Aff { r, t: c - r.apply(c) }
    }
    pub fn mul(self, o: Aff) -> Aff {
        Aff { r: self.r.mul(o.r), t: self.r.apply(o.t) + self.t }
    }
    pub fn apply(self, p: V3) -> V3 {
        self.r.apply(p) + self.t
    }
    pub fn inverse(self) -> Aff {
        let ri = self.r.inverse();
        Aff { r: ri, t: -ri.apply(self.t) }
    }
}

pub fn smoothstep(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
pub fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
/// Deterministic hash → [0, 1).
pub fn hash1(mut n: u32) -> f32 {
    n = n.wrapping_mul(0x9E3779B1) ^ (n >> 15);
    n = n.wrapping_mul(0x85EBCA77) ^ (n >> 13);
    n = n.wrapping_mul(0xC2B2AE3D) ^ (n >> 16);
    (n & 0xFFFFFF) as f32 / 16777216.0
}
pub fn hash3(x: i32, y: i32, z: i32) -> f32 {
    hash1((x as u32).wrapping_mul(73856093) ^ (y as u32).wrapping_mul(19349663) ^ (z as u32).wrapping_mul(83492791))
}
/// Value noise in 3D, range [0, 1].
pub fn vnoise(p: V3) -> f32 {
    let (xi, yi, zi) = (p.x.floor(), p.y.floor(), p.z.floor());
    let (fx, fy, fz) = (p.x - xi, p.y - yi, p.z - zi);
    let (ux, uy, uz) = (fx * fx * (3.0 - 2.0 * fx), fy * fy * (3.0 - 2.0 * fy), fz * fz * (3.0 - 2.0 * fz));
    let (x, y, z) = (xi as i32, yi as i32, zi as i32);
    let h = |a: i32, b: i32, c: i32| hash3(x + a, y + b, z + c);
    let x00 = mix(h(0, 0, 0), h(1, 0, 0), ux);
    let x10 = mix(h(0, 1, 0), h(1, 1, 0), ux);
    let x01 = mix(h(0, 0, 1), h(1, 0, 1), ux);
    let x11 = mix(h(0, 1, 1), h(1, 1, 1), ux);
    mix(mix(x00, x10, uy), mix(x01, x11, uy), uz)
}
