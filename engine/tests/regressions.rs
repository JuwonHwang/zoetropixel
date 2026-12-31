// Regressions: inputs that used to crash the engine or draw the wrong thing.
use serde_json::{json, Value};
use zpx_engine::anim::Player;
use zpx_engine::export::gif_schedule;
use zpx_engine::spec::Style;
use zpx_engine::{load_asset, project, render_clip};

fn example(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/../assets/{name}.zpa.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}

// One value of the wrong type used to drop the whole style, per-direction res and angle included
#[test]
fn a_bad_style_value_drops_only_itself() {
    let mut v = example("slime");
    v["style"] = json!({ "bands": "3", "outline": "none" });
    let a = load_asset(&v.to_string()).unwrap();
    let st = Style::layered(&a, &json!({ "res": 32, "angle": "30", "elev": 40 }));
    assert_eq!((st.res, st.angle, st.elev, st.outline.as_str()), (32, 0.0, 40.0, "none"));
    assert_eq!(Style::bad_fields(&json!({ "bands": "3", "angle": "30", "res": 48, "unknown": 1 })).len(), 2);
    let errs = project::structure(&v).err().expect("a bad style value is an error");
    assert!(errs.iter().any(|d| d.code == "asset.style"), "{errs:?}");
}

// f32::clamp panicked (min > max) when a bone of an IK chain had no length
#[test]
fn ik_with_a_vanished_bone_does_not_panic() {
    let mut v = example("beast");
    for k in v["clips"]["idle"]["keys"].as_array_mut().unwrap() {
        k["pose"]["armL"] = json!({ "scale": [0, 0, 0] });
    }
    let a = load_asset(&v.to_string()).unwrap();
    render_clip(&a, "idle", &Style::layered(&a, &json!({ "res": 32 }))).unwrap();
}

// A clip that plays once stopped 1/60 s short of its last key
#[test]
fn a_once_clip_ends_on_its_last_key() {
    let a = load_asset(&example("slime").to_string()).unwrap();
    let c = &a.clips["jump"];
    assert!(!c.looped);
    let p = Player::new(&a, c, 64.0).unwrap();
    let frames = p.bake();
    assert_eq!(frames.len(), p.frame_count());
    assert!((frames.last().unwrap().pose_t - c.duration).abs() < 1e-5);
    assert_eq!(frames[0].pose_t, 0.0);
}

// Browsers play a GIF delay under 2 cs as 10 cs: no kept frame may have one, and the total length is kept
#[test]
fn gif_delays_stay_playable() {
    let s = gif_schedule(&vec![1000.0 / 60.0; 60]);
    assert!(s.iter().all(|&(_, d)| d >= 2));
    assert_eq!(s.iter().map(|&(_, d)| d as u32).sum::<u32>(), 100);
    assert_eq!(s[0].0, 0);
    let t = gif_schedule(&vec![1000.0 / 30.0; 30]);
    assert_eq!((t.len(), t.iter().map(|&(_, d)| d as u32).sum::<u32>()), (30, 100));
    assert_eq!(gif_schedule(&[5.0]), vec![(0, 2)]);
}
