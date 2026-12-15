// The camera turns about the vertical axis through the origin and tilts about the point of that axis at the middle
// of the frame seen from the side.
use serde_json::json;
use zpx_engine::spec::{Asset, Style, ViewBox};
use zpx_engine::{diagnose, project::RenderSettings, render::Ctx, render_still, sheet};

fn example(name: &str) -> Asset {
    zpx_engine::load_asset(&std::fs::read_to_string(format!("{}/../assets/{name}.zpa.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}

#[test]
fn the_origin_keeps_the_frame_middle_in_place_as_the_view_angle_rises() {
    let v = ViewBox { size: 4.0, pivot: [0.4, 0.9] };
    assert_eq!(v.at(0.0, false), [0.4, 0.9]);
    let at60 = v.at(60.0, false);
    assert!((at60[1] - 0.7).abs() < 1e-5 && at60[0] == 0.4, "{at60:?}");
    assert!((v.at(90.0, false)[1] - 0.5).abs() < 1e-5);
    // oblique keeps heights, so the origin stays
    assert_eq!(v.at(60.0, true), [0.4, 0.9]);
    // the renderer and the sheet use it; pivot_fixed asks for view.pivot as it is
    let a = example("slime");
    assert!((Ctx::new(&a, &Style::layered(&a, &json!({ "elev": 90 }))).unwrap().pivot[1] - 0.5).abs() < 1e-5);
    assert_eq!(Ctx::new(&a, &Style::layered(&a, &json!({ "elev": 90, "pivot_fixed": true }))).unwrap().pivot, a.view.pivot);
    let s = RenderSettings { height: 32, elev: 90.0, angles: vec![0.0], clips: vec![], ..Default::default() };
    let sh = sheet::render(&a, &s, &|| false).unwrap();
    assert_eq!(sh.meta["engine"]["pivot"], json!([16.0, 16.0]));
    assert_eq!(sh.meta["engine"]["span"], json!(a.view.size));
}

#[test]
fn seen_from_above_a_figure_stays_in_the_frame() {
    // tilted about the ground point, a figure with its pivot near the bottom was cut seen from above (issue #3)
    for name in ["beast", "wyvern", "slime", "crustacean", "thornbloom", "wisp"] {
        let a = example(name);
        let l = render_still(&a, &Style::layered(&a, &json!({ "res": 64, "elev": 90, "angle": 0 }))).unwrap();
        let n = l.w;
        let edge = (0..n).any(|k| [k, (n - 1) * n + k, k * n, k * n + n - 1].iter().any(|&i| l.baked[i * 4 + 3] != 0));
        assert!(!edge, "{name} touches the frame edge seen from above");
    }
}

#[test]
fn an_axis_away_from_the_frame_middle_is_reported() {
    let mut a = example("mech");
    let s = RenderSettings { height: 64, elev: 0.0, angles: vec![0.0], clips: vec![], ..Default::default() };
    a.view.pivot[0] = 0.37;
    assert!(diagnose::run(&a, &s, true, &[]).iter().any(|x| x.code == "model.axis"));
    a.view.pivot[0] = 0.5;
    assert!(!diagnose::run(&a, &s, true, &[]).iter().any(|x| x.code == "model.axis"));
}
