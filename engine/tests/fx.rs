// FX assets placed in model clips: assembly, drawing into the FX layers, checks.
use serde_json::json;
use zpx_engine::fx::{self, Lib};
use zpx_engine::spec::{Asset, FxUse, Style};
use zpx_engine::{load_asset, render_clip, render_clip_fx};

fn mech() -> Asset {
    load_asset(include_str!("../../assets/mech.zpa.json")).unwrap()
}
fn lib() -> Lib {
    Lib::from([("fx/muzzle-flash".to_string(), load_asset(include_str!("../../tests/fixtures/engine/fx/muzzle-flash.zpa.json")).unwrap())])
}
/// The muzzle flash on the mech's barrel at the shot of "fire", at the muzzle.
fn flash(t: f32) -> FxUse {
    serde_json::from_value(json!({ "use": "fx/muzzle-flash", "bone": "barrel", "pos": [0.74, 1.62, 1.29], "t": t })).unwrap()
}
fn style(a: &Asset) -> Style {
    Style::layered(a, &json!({ "res": 64 }))
}
fn count(v: &[u8]) -> usize {
    v.chunks(4).filter(|p| p[3] > 0).count()
}

#[test]
fn a_placed_fx_is_drawn_into_the_fx_layers_while_it_plays() {
    let mut a = mech();
    let fire = a.clips.get_mut("fire").unwrap();
    fire.fx.push(flash(1.06));
    let (with, without) = (render_clip_fx(&a, "fire", &style(&a), &lib()).unwrap(), render_clip(&a, "fire", &style(&a)).unwrap());
    let shot = (1.06 * 60.0) as usize;
    for (f, (l, l0)) in with.frames.iter().zip(&without.frames).enumerate() {
        // the body is the same with or without the placed FX
        assert_eq!(l.body(), l0.body(), "body of frame {f}");
        assert_eq!(l.albedo, l0.albedo, "albedo of frame {f}");
        let fx = l.has_fx().then(|| count(&l.fx_front) + count(&l.fx_back)).unwrap_or(0);
        if f < shot {
            assert_eq!(fx, 0, "frame {f} is before the shot");
        }
        if (shot + 1..shot + 6).contains(&f) {
            assert!(fx > 10, "frame {f} is during the flash: {fx} FX pixels");
        }
        if f > shot + 30 {
            assert_eq!(fx, 0, "frame {f} is after the flash and its sparks");
        }
    }
}

#[test]
fn a_placed_fx_follows_its_bone() {
    // the same flash placed on the shield instead of the barrel lands elsewhere in the frame
    let at = |bone: &str| {
        let mut a = mech();
        let fire = a.clips.get_mut("fire").unwrap();
        let mut u = flash(1.06);
        u.bone = Some(bone.into());
        fire.fx.push(u);
        let l = &render_clip_fx(&a, "fire", &style(&a), &lib()).unwrap().frames[(1.06 * 60.0) as usize + 2];
        let (mut sx, mut n) = (0.0, 0.0);
        for (i, p) in l.fx_front.chunks(4).chain(l.fx_back.chunks(4)).enumerate() {
            if p[3] > 0 {
                sx += (i % (l.w * l.h) % l.w) as f32;
                n += 1.0;
            }
        }
        assert!(n > 0.0, "the flash on {bone} is drawn");
        sx / n
    };
    assert!((at("barrel") - at("hips")).abs() > 1.0, "the flash moves with the bone it is placed on");
}

#[test]
fn placements_that_cannot_be_drawn_are_named() {
    let mut a = mech();
    let fire = a.clips.get_mut("fire").unwrap();
    fire.fx.push(flash(1.0));
    fire.fx.push(serde_json::from_value(json!({ "use": "fx/none", "t": 0.5 })).unwrap());
    let mut bad = flash(0.2);
    bad.bone = Some("tail".into());
    fire.fx.push(bad);
    let found = fx::check(&a, &lib());
    assert_eq!(found.len(), 2, "{found:?}");
    assert!(found[0].contains("fx/none") && found[0].contains("not in the project"), "{found:?}");
    assert!(found[1].contains("tail"), "{found:?}");
    // the clip still renders, with the placement that can be drawn
    assert!(render_clip_fx(&a, "fire", &style(&a), &lib()).unwrap().frames.iter().any(|l| l.has_fx()));
    // a model is not an FX asset
    let lib2 = Lib::from([("fx/none".to_string(), mech())]);
    assert!(fx::check(&a, &lib2).iter().any(|m| m.contains("not an FX asset")));
}

#[test]
fn fx_materials_keep_the_model_material_ids() {
    let mut a = mech();
    a.clips.get_mut("fire").unwrap().fx.push(flash(1.06));
    let asm = fx::assemble(&a, &a.clips["fire"], &lib());
    let (whole, model) = (zpx_engine::render::Ctx::new(&asm.asset, &style(&a)).unwrap(), zpx_engine::render::Ctx::new(&a, &style(&a)).unwrap());
    for (i, m) in model.mats.iter().enumerate() {
        assert_eq!(whole.mats[i].name, m.name);
    }
    assert_eq!(whole.mats.last().unwrap().name, "fx0/flash");
}
