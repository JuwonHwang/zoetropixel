// Color: sRGB <-> OKLab/OKLCH, ramp generation with hue shift, palette snapping.

pub type Rgb = [u8; 3];

pub fn parse_hex(s: &str) -> Rgb {
    let s = s.trim_start_matches('#');
    let n = u32::from_str_radix(s, 16).unwrap_or(0xff00ff);
    [(n >> 16) as u8, (n >> 8) as u8, n as u8]
}
pub fn to_hex(c: Rgb) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])
}
fn s2l(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}
fn l2s(c: f32) -> f32 {
    if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}
/// sRGB (0-255) → OKLab.
pub fn oklab(c: Rgb) -> [f32; 3] {
    let (r, g, b) = (s2l(c[0] as f32 / 255.0), s2l(c[1] as f32 / 255.0), s2l(c[2] as f32 / 255.0));
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s]
}
fn oklab_to_linear(lab: [f32; 3]) -> [f32; 3] {
    let l = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
    let m = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
    let s = lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2];
    let (l, m, s) = (l * l * l, m * m * m, s * s * s);
    [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
}
/// OKLCH (L 0-1, C, hue degrees) → sRGB, reducing chroma until it fits the gamut.
pub fn from_oklch(l: f32, c: f32, h: f32) -> Rgb {
    let l = l.clamp(0.0, 1.0);
    let mut c = c.max(0.0);
    for _ in 0..24 {
        let (s, co) = (h.to_radians()).sin_cos();
        let lin = oklab_to_linear([l, c * co, c * s]);
        if lin.iter().all(|&x| (-0.001..=1.001).contains(&x)) || c < 0.002 {
            return [(l2s(lin[0].clamp(0.0, 1.0)) * 255.0).round() as u8, (l2s(lin[1].clamp(0.0, 1.0)) * 255.0).round() as u8, (l2s(lin[2].clamp(0.0, 1.0)) * 255.0).round() as u8];
        }
        c *= 0.9;
    }
    let v = (l2s(l * l * l) * 255.0).round() as u8;
    [v, v, v]
}
pub fn to_oklch(c: Rgb) -> [f32; 3] {
    let lab = oklab(c);
    let ch = (lab[1] * lab[1] + lab[2] * lab[2]).sqrt();
    let mut h = lab[2].atan2(lab[1]).to_degrees();
    if h < 0.0 {
        h += 360.0;
    }
    [lab[0], ch, h]
}
pub fn dist2(a: Rgb, b: Rgb) -> f32 {
    let (x, y) = (oklab(a), oklab(b));
    (x[0] - y[0]).powi(2) + (x[1] - y[1]).powi(2) + (x[2] - y[2]).powi(2)
}
/// Move hue `h` toward `target` by at most `amount` degrees along the shorter arc.
pub fn hue_toward(h: f32, target: f32, amount: f32) -> f32 {
    let mut d = (target - h) % 360.0;
    if d > 180.0 {
        d -= 360.0;
    }
    if d < -180.0 {
        d += 360.0;
    }
    (h + d.clamp(-amount.abs(), amount.abs()) + 360.0) % 360.0
}

/// How a ramp is derived from one base color.
#[derive(Clone, Copy, Debug)]
pub struct RampRule {
    pub below: usize,      // entries darker than the base
    pub above: usize,      // entries lighter than the base
    pub d_dark: f32,       // lightness drop per dark step
    pub d_light: f32,      // lightness rise per light step
    pub hue_dark: f32,     // hue shift per dark step (degrees, toward shadow hue)
    pub hue_light: f32,    // hue shift per light step (toward light hue)
    pub chroma_dark: f32,  // chroma multiplier per dark step
    pub chroma_light: f32, // chroma multiplier per light step
    pub shadow_hue: f32,
    pub light_hue: f32,
}

/// Ramp from dark to light; returns (colors, index of the base color).
pub fn make_ramp(base: Rgb, r: &RampRule) -> (Vec<Rgb>, usize) {
    let [l, c, h] = to_oklch(base);
    let neutral = c < 0.02;
    let mut out = Vec::new();
    for i in (1..=r.below).rev() {
        let k = i as f32;
        // dark steps: a first step gains a little chroma, deeper ones lose it; hue moves toward the shadow hue
        let li = (l - r.d_dark * k * (1.0 + 0.12 * (k - 1.0))).max(0.06);
        let ci = if neutral { c + 0.012 * k } else { c * r.chroma_dark.powf(k) * (1.0 + 0.10 * (2.0 - k).max(0.0)) };
        let hi = if neutral { r.shadow_hue } else { hue_toward(h, r.shadow_hue, r.hue_dark * k) };
        out.push(from_oklch(li, ci, hi));
    }
    out.push(base);
    for i in 1..=r.above {
        let k = i as f32;
        let li = (l + r.d_light * k).min(0.985);
        let ci = if neutral { c + 0.008 * k } else { c * r.chroma_light.powf(k) };
        let hi = if neutral { r.light_hue } else { hue_toward(h, r.light_hue, r.hue_light * k) };
        out.push(from_oklch(li, ci, hi));
    }
    (out, r.below)
}

/// Snap a ramp to a fixed palette: nearest palette color per entry, kept monotonic in lightness.
pub fn snap_ramp(ramp: &[Rgb], pal: &[Rgb]) -> Vec<Rgb> {
    if pal.is_empty() {
        return ramp.to_vec();
    }
    let mut out: Vec<Rgb> = Vec::new();
    for (i, &c) in ramp.iter().enumerate() {
        let floor_l = if i > 0 { oklab(out[i - 1])[0] } else { -1.0 };
        let mut best = None;
        let mut bd = f32::MAX;
        for &p in pal {
            if oklab(p)[0] < floor_l - 1e-4 {
                continue;
            }
            let d = dist2(c, p);
            if d < bd {
                bd = d;
                best = Some(p);
            }
        }
        out.push(best.unwrap_or(if i > 0 { out[i - 1] } else { pal[0] }));
    }
    out
}
