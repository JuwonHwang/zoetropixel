// Runtime 2D lighting, reference implementation on the CPU. It reads only the exported textures of one frame
// (normal, depth, AO, material, emission, albedo) and the ramp table; the GLSL shader in runtime/relight.js
// implements the same steps.
//
// Palette-ramp relighting: lights do not multiply the albedo. They produce a tone per pixel, the tone picks an
// entry of the material's ramp (the same quantization as the baked sprite), and the light color only tints
// that entry by a bounded amount. Clusters and ramps therefore survive any light setup.
use crate::color::Rgb;
use crate::render::{kind_params, level_for, Layers, MatInfo};

#[derive(Clone, Debug)]
pub struct Light {
    /// 0 = directional (dir is the direction toward the light), 1 = point, 2 = spot
    pub kind: u8,
    /// Position in sprite pixels (x right, y down) and height z toward the viewer.
    pub pos: [f32; 3],
    pub dir: [f32; 3],
    pub color: [f32; 3],
    pub intensity: f32,
    /// Distance in pixels where a point or spot light reaches zero.
    pub radius: f32,
    /// Spot: cosine of the half angle.
    pub cone: f32,
}

#[derive(Clone, Debug)]
pub struct Env {
    pub ambient: [f32; 3],
    /// 0..1: how bright surfaces are with no light on them (1 = like the baked sprite's shadow side).
    pub ambient_level: f32,
    /// 0..1: how far a light color may tint a ramp color.
    pub tint: f32,
    /// Steps of the contact shadow search in the depth map (0 = off).
    pub shadow_steps: u32,
    /// Weight of the lights other than the strongest one.
    pub fill: f32,
}
impl Default for Env {
    fn default() -> Self {
        Env { ambient: [1.0, 1.0, 1.0], ambient_level: 1.0, tint: 0.35, shadow_steps: 10, fill: 0.35 }
    }
}

fn norm(v: [f32; 3]) -> [f32; 3] {
    let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-6);
    [v[0] / l, v[1] / l, v[2] / l]
}
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Lit RGBA frame from the channels of `l`.
pub fn relight(l: &Layers, mats: &[MatInfo], lights: &[Light], env: &Env) -> Vec<u8> {
    let (w, h) = (l.w, l.h);
    let range = w as f32;
    let depth_px = |i: usize| (l.depth[i] as f32 / 65535.0 - 0.5) * range;
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if l.material[i * 4 + 3] == 0 {
                continue;
            }
            let m = &mats[(l.material[i * 4] as usize).min(mats.len() - 1)];
            let flags = l.material[i * 4 + 2];
            let alb = [l.albedo[i * 4], l.albedo[i * 4 + 1], l.albedo[i * 4 + 2]];
            let emi = [l.emission[i * 4], l.emission[i * 4 + 1], l.emission[i * 4 + 2]];
            let n = norm([l.normal[i * 4] as f32 / 127.5 - 1.0, l.normal[i * 4 + 1] as f32 / 127.5 - 1.0, l.normal[i * 4 + 2] as f32 / 127.5 - 1.0]);
            let d0 = depth_px(i);
            let kp = kind_params(m.kind);
            let (mut sum, mut best, mut spec) = (0.0f32, 0.0f32, 0.0f32);
            let mut tint = [0.0f32; 3];
            for lt in lights {
                // screen distance to a point light: the shadow walk stops there
                let reach = if lt.kind == 0 { f32::MAX } else { ((lt.pos[0] - (x as f32 + 0.5)).powi(2) + (lt.pos[1] - (y as f32 + 0.5)).powi(2)).sqrt() };
                let (ldir, att) = if lt.kind == 0 {
                    (norm(lt.dir), 1.0)
                } else {
                    // light vector in view space: x right, y up, z toward the viewer
                    let v = [lt.pos[0] - (x as f32 + 0.5), (y as f32 + 0.5) - lt.pos[1], lt.pos[2] - d0];
                    let dist = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
                    let mut a = (1.0 - dist / lt.radius.max(1.0)).clamp(0.0, 1.0);
                    a *= a;
                    let ld = norm(v);
                    if lt.kind == 2 {
                        let c = -dot(ld, norm(lt.dir));
                        a *= ((c - lt.cone) / (1.0 - lt.cone).max(1e-3)).clamp(0.0, 1.0);
                    }
                    (ld, a)
                };
                if att <= 0.0 {
                    continue;
                }
                let ndl = dot(n, ldir);
                let mut c = ((ndl + kp.wrap) / (1.0 + kp.wrap)).clamp(0.0, 1.0) * att * lt.intensity;
                if c <= 0.0 {
                    continue;
                }
                // contact shadow: walk the depth map toward the light; an occluder is a nearer surface within a thickness limit
                if env.shadow_steps > 0 && flags & 1 == 0 {
                    let lxy = (ldir[0] * ldir[0] + ldir[1] * ldir[1]).sqrt();
                    if lxy > 0.05 {
                        let (sx, sy, sz) = (ldir[0] / lxy, -ldir[1] / lxy, ldir[2] / lxy);
                        for k in 1..=env.shadow_steps {
                            let (px, py) = (x as f32 + 0.5 + sx * k as f32, y as f32 + 0.5 + sy * k as f32);
                            if px < 0.0 || py < 0.0 || px >= w as f32 || py >= h as f32 {
                                break;
                            }
                            let j = py as usize * w + px as usize;
                            if k as f32 > reach {
                                break;
                            }
                            // empty pixels and outline pixels (which sit on the silhouette, not on a surface) do not block
                            if l.material[j * 4 + 3] == 0 || l.material[j * 4 + 2] & 1 != 0 {
                                continue;
                            }
                            let ray = d0 + 1.5 + sz * k as f32;
                            let dj = depth_px(j);
                            if dj > ray && dj < ray + 14.0 {
                                c = 0.0;
                                break;
                            }
                        }
                    }
                }
                sum += c;
                best = best.max(c);
                for k in 0..3 {
                    tint[k] += lt.color[k] * c;
                }
                if kp.spec_p > 0.0 && c > 0.0 {
                    let hv = norm([ldir[0], ldir[1], ldir[2] + 1.0]);
                    spec = spec.max(dot(n, hv).max(0.0).powf(kp.spec_p) * (att * lt.intensity).min(1.0) * (m.gloss).min(1.0));
                }
            }
            // bounded response: the strongest light sets the form, the others add a restrained fill
            let lit = (best + env.fill * (sum - best)).min(1.0);
            let ao = l.ao[i] as f32 / 255.0;
            let tone = 0.85 * lit + 0.15 * ao.powf(kp.aow) * env.ambient_level;
            let ry = 2.0 * n[2] * n[1];
            let level = level_for(m.kind, tone, spec, n[2], ry, w >= 96, m.gloss);
            let idx = (m.base as i32 + level as i32).clamp(0, m.ramp.len() as i32 - 1) as usize;
            let mut c: Rgb = m.ramp[idx];
            if flags & 4 != 0 {
                // unlit surfaces (energy, flat features) keep their own color
                c = if emi[0] as u32 + emi[1] as u32 + emi[2] as u32 > 0 { emi } else { alb };
            } else if flags & 1 != 0 {
                // outline: the contour color; under strong light it takes the material's darkest ramp entry
                c = if lit > 0.75 { m.ramp[0] } else { alb };
            } else if flags & 2 != 0 {
                c = m.ramp[idx.saturating_sub(2)];
            }
            // bounded tint: lit bands lean toward the light color, shadow bands toward the ambient color
            let mut t = env.ambient;
            if sum > 1e-4 && level >= 0 {
                let mx = (tint[0].max(tint[1]).max(tint[2]) / sum).max(1e-4);
                let k = (lit * 1.5).min(1.0);
                for q in 0..3 {
                    t[q] = env.ambient[q] * (1.0 - k) + (tint[q] / sum / mx) * k;
                }
            }
            for q in 0..3 {
                let f = 1.0 - env.tint + env.tint * t[q];
                let mut v = c[q] as f32 * if flags & 4 != 0 { 1.0 } else { f };
                v = v.max(emi[q] as f32);
                out[i * 4 + q] = v.clamp(0.0, 255.0).round() as u8;
            }
            out[i * 4 + 3] = 255;
        }
    }
    out
}
pub const GLSL: &str = include_str!("../../runtime/relight.frag");
