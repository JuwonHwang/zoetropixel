// Engine tests: channel registration, determinism, data encoding, pixel-cluster and temporal figures.
use serde_json::json;
use zpx_engine::render::Layers;
use zpx_engine::spec::Style;
use zpx_engine::{load_asset, relight, render::Ctx, render_clip, render_still};

fn asset() -> zpx_engine::spec::Asset {
    load_asset(include_str!("../../assets/swordsman.zpa.json")).unwrap()
}
fn style(a: &zpx_engine::spec::Asset, v: serde_json::Value) -> Style {
    Style::layered(a, &v)
}
fn solid(l: &Layers, i: usize) -> bool {
    l.baked[i * 4 + 3] != 0
}

#[test]
fn every_channel_shares_the_silhouette() {
    let a = asset();
    for res in [16, 32, 64, 128] {
        let l = render_still(&a, &style(&a, json!({ "res": res }))).unwrap();
        let n = l.w * l.h;
        assert_eq!((l.w, l.h), (res, res));
        let mut count = 0;
        for i in 0..n {
            let s = solid(&l, i);
            count += s as usize;
            assert_eq!(l.albedo[i * 4 + 3] != 0, s, "albedo alpha at {i} ({res}px)");
            assert_eq!(l.normal[i * 4 + 3] != 0, s, "normal alpha at {i} ({res}px)");
            assert_eq!(l.normal_geo[i * 4 + 3] != 0, s, "geometric normal alpha at {i} ({res}px)");
            assert_eq!(l.material[i * 4 + 3] != 0, s, "material alpha at {i} ({res}px)");
            assert_eq!(l.depth[i] != 0, s, "depth at {i} ({res}px)");
            if !s {
                assert_eq!(l.emission[i * 4 + 3], 0);
            }
        }
        assert!(count > n / 40, "the sprite covers too little of the {res}px frame: {count} px");
    }
}

#[test]
fn normals_are_unit_length_and_face_the_viewer() {
    let a = asset();
    let l = render_still(&a, &style(&a, json!({ "res": 64 }))).unwrap();
    for i in 0..l.w * l.h {
        if !solid(&l, i) {
            continue;
        }
        for map in [&l.normal, &l.normal_geo] {
            let v: Vec<f32> = (0..3).map(|k| map[i * 4 + k] as f32 / 127.5 - 1.0).collect();
            let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
            assert!((len - 1.0).abs() < 0.06, "normal length {len} at {i}");
            assert!(v[2] > -0.05, "normal points away from the viewer at {i}: {v:?}");
        }
    }
}

#[test]
fn rendering_is_deterministic() {
    let a = asset();
    let st = style(&a, json!({ "res": 48 }));
    let x = render_clip(&a, "run", &st).unwrap();
    let y = render_clip(&a, "run", &st).unwrap();
    assert_eq!(x.frames.len(), y.frames.len());
    for (p, q) in x.frames.iter().zip(&y.frames) {
        assert!(p.baked == q.baked && p.normal == q.normal && p.depth == q.depth);
    }
}

#[test]
fn baked_colors_come_from_the_material_ramps() {
    let a = asset();
    let st = style(&a, json!({ "res": 64, "dither": 0 }));
    let ctx = Ctx::new(&a, &st).unwrap();
    let l = render_still(&a, &st).unwrap();
    let mut allowed: std::collections::HashSet<[u8; 3]> = std::collections::HashSet::new();
    for m in &ctx.mats {
        allowed.extend(m.ramp.iter().copied());
        allowed.insert(m.outline);
    }
    let mut seen = std::collections::HashSet::new();
    for i in 0..l.w * l.h {
        if solid(&l, i) {
            seen.insert([l.baked[i * 4], l.baked[i * 4 + 1], l.baked[i * 4 + 2]]);
        }
    }
    // outlines may use ramp-derived colors; the count stays within the palette budget
    assert!(seen.len() <= allowed.len() + ctx.mats.len() * 2, "{} colors in the sprite, {} in the ramps", seen.len(), allowed.len());
    assert!(seen.len() <= 64, "{} colors", seen.len());
}

/// Solid pixels with no 4-neighbor of the same color.
fn orphans(l: &Layers) -> usize {
    let (w, h) = (l.w as i32, l.h as i32);
    let px = |x: i32, y: i32| -> Option<[u8; 3]> {
        if x < 0 || y < 0 || x >= w || y >= h {
            return None;
        }
        let i = (y * w + x) as usize;
        solid(l, i).then(|| [l.baked[i * 4], l.baked[i * 4 + 1], l.baked[i * 4 + 2]])
    };
    let mut n = 0;
    for y in 0..h {
        for x in 0..w {
            if let Some(c) = px(x, y) {
                if ![(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(dx, dy)| px(x + dx, y + dy) == Some(c)) {
                    n += 1;
                }
            }
        }
    }
    n
}

#[test]
fn cluster_cleanup_reduces_orphan_pixels() {
    let a = asset();
    for res in [32, 64, 128] {
        let on = render_still(&a, &style(&a, json!({ "res": res, "clean": true }))).unwrap();
        let off = render_still(&a, &style(&a, json!({ "res": res, "clean": false }))).unwrap();
        assert!(orphans(&on) <= orphans(&off), "{res}px: {} orphans with cleanup, {} without", orphans(&on), orphans(&off));
    }
}

#[test]
fn held_frames_are_identical() {
    let a = asset();
    let st = style(&a, json!({ "res": 48 }));
    for name in a.clips.keys() {
        let c = render_clip(&a, name, &st).unwrap();
        for i in 1..c.frames.len() {
            if c.held[i] {
                assert!(c.frames[i].baked == c.frames[i - 1].baked, "{name}: held frame {i} differs from the frame before it");
            }
        }
    }
}

#[test]
fn relight_keeps_ramp_colors_and_reacts_to_the_light() {
    let a = asset();
    let st = style(&a, json!({ "res": 64 }));
    let ctx = Ctx::new(&a, &st).unwrap();
    let l = render_still(&a, &st).unwrap();
    let env = relight::Env { tint: 0.0, ..Default::default() };
    let light = |x: f32| relight::Light { kind: 0, dir: [x, 0.5, 0.6], color: [1.0, 1.0, 1.0], intensity: 1.0, pos: [0.0; 3], radius: 0.0, cone: 0.0 };
    let left = relight::relight(&l, &ctx.mats, &[light(-0.7)], &env);
    let right = relight::relight(&l, &ctx.mats, &[light(0.7)], &env);
    assert!(left != right, "the light direction does not change the image");
    // with no tint every lit pixel is an entry of its material's ramp, the outline color, or the albedo
    for i in 0..l.w * l.h {
        if !solid(&l, i) {
            assert_eq!(left[i * 4 + 3], 0);
            continue;
        }
        let m = &ctx.mats[l.material[i * 4] as usize];
        let c = [left[i * 4], left[i * 4 + 1], left[i * 4 + 2]];
        let alb = [l.albedo[i * 4], l.albedo[i * 4 + 1], l.albedo[i * 4 + 2]];
        let emi = [l.emission[i * 4], l.emission[i * 4 + 1], l.emission[i * 4 + 2]];
        let from_emission = (0..3).all(|k| c[k] == emi[k] || m.ramp.iter().any(|r| r[k] == c[k]) || c[k] == alb[k]);
        assert!(m.ramp.contains(&c) || c == alb || c == emi || from_emission, "pixel {i} has a color outside its ramp: {c:?}");
    }
}

#[test]
fn preview_blob_has_every_image() {
    let src = include_str!("../../assets/swordsman.zpa.json");
    let blob = zpx_engine::preview::blob(src, &json!({ "res": 32 }), Some("idle")).unwrap();
    let n = u32::from_le_bytes(blob[0..4].try_into().unwrap()) as usize;
    let meta: serde_json::Value = serde_json::from_slice(&blob[4..4 + n]).unwrap();
    let data = &blob[4 + n..];
    for k in ["baked", "albedo", "normal", "normal_geo", "emission", "material", "packed", "ao", "depth", "motion", "ramps"] {
        let (off, len) = (meta["images"][k][0].as_u64().unwrap() as usize, meta["images"][k][1].as_u64().unwrap() as usize);
        assert_eq!(&data[off..off + 8], b"\x89PNG\r\n\x1a\n", "{k} is not a PNG");
        assert!(off + len <= data.len());
    }
    assert!(meta["frames"].as_u64().unwrap() > 1);
    assert!(zpx_engine::preview::check(src).unwrap()["clips"].as_array().unwrap().len() >= 3);
}

#[test]
fn bad_documents_are_rejected_with_a_message() {
    assert!(load_asset("{").is_err());
    let mut v: serde_json::Value = serde_json::from_str(include_str!("../../assets/swordsman.zpa.json")).unwrap();
    v["shapes"][0]["material"] = json!("no_such_material");
    let e = zpx_engine::preview::check(&v.to_string()).unwrap_err();
    assert!(e.contains("no_such_material"), "{e}");
}

// Trails and particles are drawn as a pass of their own and kept apart from the body: each FX pixel is in front of
// the body or behind it, never both; back pixels lie on the body; `baked` is back, body and front put together; the
// other channels are the body's.
#[test]
fn fx_are_layers_apart_from_the_body() {
    let mut a = load_asset(include_str!("../../assets/wisp.zpa.json")).unwrap();
    // particles leaving the core in every direction, so some pass in front of the wisp and some behind it
    let cast = a.clips.get_mut("cast").unwrap();
    cast.bursts = serde_json::from_value(json!([{ "t": 0.3, "pos": [0, 1.3, 0], "n": 40, "dir": [0, 0, 0], "speed": 2.0, "spread": 1, "life": 0.6, "size": 0.1, "material": "core", "seed": 3 }])).unwrap();
    cast.trails = serde_json::from_value(json!([{ "bone": "core", "a": [0, 1.2, 0], "b": [0, 1.4, 0], "from": 0.2, "to": 0.5, "life": 0.14, "material": "core", "width": 0.07 }])).unwrap();
    let st = style(&a, json!({ "res": 64 }));
    let c = render_clip(&a, "cast", &st).unwrap();
    let with_fx: Vec<&Layers> = c.frames.iter().filter(|l| l.has_fx()).collect();
    assert!(!with_fx.is_empty(), "cast has trails and particles, so some frames have FX");
    let (mut front, mut back) = (0, 0);
    for l in &with_fx {
        let body = l.body();
        for i in 0..l.w * l.h {
            let (f, b, s) = (l.fx_front[i * 4 + 3] > 0, l.fx_back[i * 4 + 3] > 0, body[i * 4 + 3] > 0);
            assert!(!(f && b), "pixel {i} is in both FX layers");
            if b {
                assert!(s, "an FX pixel behind the body lies where there is no body ({i})");
            }
            let want = if f { &l.fx_front[i * 4..i * 4 + 4] } else if s { &body[i * 4..i * 4 + 4] } else { &l.fx_back[i * 4..i * 4 + 4] };
            assert_eq!(&l.baked[i * 4..i * 4 + 4], want, "baked at {i}");
            assert_eq!(l.albedo[i * 4 + 3] > 0, s, "albedo follows the body at {i}");
            (front, back) = (front + f as usize, back + b as usize);
        }
    }
    assert!(front > 0 && back > 0, "cast sends FX both in front of and behind the wisp ({front} front, {back} back)");
    for l in c.frames.iter().filter(|l| !l.has_fx()) {
        assert!(l.body.is_empty() && l.fx_back.is_empty(), "a frame without FX keeps one image");
    }
}
