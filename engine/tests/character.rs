use serde_json::json;
use zpx_engine::{load_asset, render_still, spec::Style};

fn sample() -> serde_json::Value {
    json!({
        "view":{"size":2,"pivot":[0.5,0.5]},
        "bones":[{"name":"head","pos":[0,0,0]}],
        "materials":{"skin":{"kind":"flat","color":"#eeeeee"},"ink":{"kind":"flat","color":"#ff0000"}},
        "shapes":[
            {"bone":"head","material":"skin","group":"face","prim":{"type":"sphere","r":0.65}},
            {"bone":"head","material":"ink","group":"face","pos":[0,0,0.65],
             "prim":{"type":"sphere","r":0.03},"landmark":[3,2],"landmark_mask":["###","#.."]}
        ]
    })
}

fn render(doc: &serde_json::Value, angle: f32) -> Result<Vec<u8>, String> {
    let asset = load_asset(&doc.to_string())?;
    let style = Style { res: 48, angle, elev: 0.0, ..Default::default() };
    Ok(render_still(&asset, &style)?.albedo)
}

fn ink(doc: &serde_json::Value, angle: f32) -> usize {
    render(doc, angle).unwrap().chunks_exact(4).filter(|p| p[0] > 200 && p[1] < 20 && p[3] > 0).count()
}

#[test]
fn face_mask_respects_orientation_surface_and_size() {
    let mut a = sample();
    assert_eq!(ink(&a, 0.0), 4);
    a["shapes"][1]["rot"] = json!([0,180,0]);
    assert_eq!(ink(&a, 0.0), 0);
    a["shapes"][1]["rot"] = json!([0,0,0]);
    a["shapes"][0]["group"] = json!("hair");
    assert_eq!(ink(&a, 0.0), 0);
    a["shapes"][0]["group"] = json!("face");
    a["shapes"][1]["landmark_mask"] = json!(["#"]);
    assert!(render(&a, 0.0).is_err());
    a["shapes"][1].as_object_mut().unwrap().remove("landmark_mask");
    assert_eq!(ink(&a, 0.0), 6);
}

#[test]
fn lathe_depth_changes_profile_and_defaults_to_round() {
    let mut a = sample();
    a["shapes"].as_array_mut().unwrap().truncate(1);
    a["shapes"][0]["prim"] = json!({"type":"lathe","profile":[[0.5,-0.5],[0.5,0.5]]});
    let front = render(&a, 0.0).unwrap();
    a["shapes"][0]["prim"]["depth_ratio"] = json!(1);
    assert_eq!(render(&a, 0.0).unwrap(), front);
    let area = |pixels: Vec<u8>| pixels.chunks_exact(4).filter(|p| p[3] > 0).count();
    a["shapes"][0]["prim"]["depth_ratio"] = json!(0.5);
    assert_eq!(area(render(&a, 0.0).unwrap()), area(front));
    assert!(area(render(&a, 90.0).unwrap()) < area(render(&a, 0.0).unwrap()) * 2 / 3);
    a["shapes"][0]["prim"]["depth_ratio"] = json!(0);
    assert!(render(&a, 0.0).is_err());
}

#[test]
fn diagnoses_hidden_and_overlapping_marks_only_on_the_front() {
    let mut a = sample();
    let settings = zpx_engine::project::RenderSettings { height: 48, angles: vec![0.0], elev: 0.0, ..Default::default() };
    let finds = |doc: &serde_json::Value, code: &str| {
        let model = load_asset(&doc.to_string()).unwrap();
        zpx_engine::diagnose::run(&model, &settings, true, &[]).iter().any(|d| d.code == code)
    };
    assert!(!finds(&a, "model.mask_hidden"));
    let duplicate = a["shapes"][1].clone();
    a["shapes"].as_array_mut().unwrap().push(duplicate);
    assert!(finds(&a, "model.mask_overlap"));
    a["shapes"][0]["group"] = json!("hair");
    assert!(finds(&a, "model.mask_hidden"));
    assert!(!finds(&a, "model.mask_overlap"));
}

#[test]
fn facial_detail_check_scales_with_output_size() {
    let mut a = sample();
    a["shapes"][1]["landmark"] = json!([1, 1]);
    a["shapes"][1]["landmark_mask"] = json!(["#"]);
    a["shapes"][1]["pos"] = json!([-0.1, 0, 0.65]);
    let mut other = a["shapes"][1].clone();
    other["pos"] = json!([0.1, 0, 0.65]);
    a["shapes"].as_array_mut().unwrap().push(other);
    let model = load_asset(&a.to_string()).unwrap();
    let warns = |height| {
        let s = zpx_engine::project::RenderSettings { height, angles: vec![0.0], elev: 0.0, ..Default::default() };
        zpx_engine::diagnose::run(&model, &s, true, &[]).iter().any(|d| d.code == "model.eye_detail")
    };
    assert!(warns(48));
    assert!(!warns(6));
}

#[test]
fn isolated_mask_dropout_in_a_clip_is_reported() {
    let mut a = sample();
    a["bones"].as_array_mut().unwrap().push(json!({"name":"mark","parent":"head","pos":[0,0,0.65]}));
    a["shapes"][1]["bone"] = json!("mark");
    a["clips"]["idle"] = json!({"duration":0.5,"loop":true,"keys":[
        {"t":0,"pose":{}},
        {"t":0.166667,"pose":{"mark":{"pos":[0,0,0]}}},
        {"t":0.25,"pose":{"mark":{"pos":[0,0,0.35]}}},
        {"t":0.333333,"pose":{"mark":{"pos":[0,0,0]}}}
    ]});
    let s = zpx_engine::project::RenderSettings { height: 48, angles: vec![0.0], elev: 0.0, ..Default::default() };
    let model = load_asset(&a.to_string()).unwrap();
    let findings = zpx_engine::diagnose::run(&model, &s, false, &["idle".into()]);
    assert!(findings.iter().any(|d| d.code == "clip.mask_flicker"), "{findings:?}");
}

#[test]
fn character_materials_are_lit_and_keep_existing_kind_ids() {
    use zpx_engine::render::{level_for, KINDS};
    assert_eq!(KINDS[9], "flat");
    for kind in ["portrait", "hair", "glossy"] {
        let mut a = sample();
        a["materials"]["skin"]["kind"] = json!(kind);
        let asset = load_asset(&a.to_string()).unwrap();
        let image = render_still(&asset, &Style { res: 48, ..Default::default() }).unwrap();
        assert!(image.material.chunks_exact(4).any(|p| p[3] > 0 && p[2] & 4 == 0));
    }
    assert_eq!(level_for(10, 0.5, 0.8, 0.9, 0.1, false, 1.0), 2);
    assert_eq!(level_for(10, 0.5, 0.8, 0.9, 0.5, false, 1.0), 0);
    assert_eq!(level_for(11, 0.5, 0.5, 0.9, 0.5, false, 1.0), 2);
}
