// Pipeline tests: a build from stand-in agent output through save, reopen, studio edit, fix, re-render and export.
// The asset documents in tests/fixtures/engine stand for what the agent writes after each stage.
use serde_json::{json, Value};
use zpx_engine::project::*;
use zpx_engine::{folder, sheet};

fn fx(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/../tests/fixtures/engine/{name}.zpa.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}
fn clip(id: &str, looped: bool) -> ClipSpec {
    ClipSpec { id: id.into(), name: id.into(), desc: String::new(), sec: Some(1.0), fps: Some(12), looped: Some(looped) }
}
fn settings() -> RenderSettings {
    RenderSettings { height: 64, elev: 30.0, clips: vec![clip("idle", true), clip("jump", false)], ..Default::default() }
}
fn project() -> Engine {
    let mut e = Engine::new();
    e.configure(Request { prompt: "노란 우비를 입은 개구리. 64px 쿼터뷰, 8방향. 대기는 1초 12fps 루프, 점프는 1초 12fps 단발".into(), refs: vec![], concept: Some("w:c1-1".into()) }, settings()).unwrap();
    e
}
/// Runs one agent stage with the given document as the agent's output.
fn stage(e: &mut Engine, job: u64, id: &str, out: &Value) -> Submit {
    e.begin(job, id).unwrap();
    e.submit(job, id, out)
}
fn render(e: &mut Engine, note: &str) -> (Version, sheet::Sheet) {
    let (asset, doc, s, rev) = e.render_input().unwrap();
    let sh = sheet::render(&asset, &s, &|| false).unwrap();
    let v = e.add_version(rev, &doc, &s, sh.clips.clone(), note, 1000, "w").unwrap();
    (v, sh)
}
fn built() -> Engine {
    let mut e = project();
    let job = e.start(&Ask::Build).unwrap();
    assert_eq!(job.stages.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["model", "clip:idle", "clip:jump", "render"]);
    assert!(stage(&mut e, job.id, "model", &fx("frog-model")).ok);
    assert!(stage(&mut e, job.id, "clip:idle", &fx("frog-idle")).ok);
    assert!(stage(&mut e, job.id, "clip:jump", &fx("frog-full")).ok);
    render(&mut e, "first");
    e
}
fn png_size(b: &[u8]) -> (u32, u32) {
    assert_eq!(&b[..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
    (u32::from_be_bytes(b[16..20].try_into().unwrap()), u32::from_be_bytes(b[20..24].try_into().unwrap()))
}

#[test]
fn build_makes_two_clips_in_eight_directions() {
    let mut e = project();
    let job = e.start(&Ask::Build).unwrap();
    assert!(stage(&mut e, job.id, "model", &fx("frog-model")).ok);
    assert!(stage(&mut e, job.id, "clip:idle", &fx("frog-idle")).ok);
    assert!(stage(&mut e, job.id, "clip:jump", &fx("frog-full")).ok);
    let (v, sh) = render(&mut e, "first");
    assert_eq!(v.n, 1);
    // 2 clips x 8 directions x 12 frames
    assert_eq!(sh.frames, 2 * 8 * 12);
    let tags = sh.meta["tags"].as_array().unwrap();
    assert_eq!(tags.len(), 16);
    assert_eq!(tags[0]["name"], "idle_s");
    assert_eq!(tags[8]["name"], "jump_s");
    assert_eq!((tags[10]["name"].as_str().unwrap(), tags[10]["angle"].as_f64().unwrap()), ("jump_w", 90.0));
    for t in tags {
        assert_eq!(t["to"].as_u64().unwrap() - t["from"].as_u64().unwrap() + 1, 12);
        assert_eq!(t["loop"].as_bool().unwrap(), t["clip"] == "idle");
        assert_eq!(t["fps"].as_f64(), Some(12.0));
    }
    // 12 frames of 83.333 ms = 1 s
    let ms: f64 = sh.meta["ms"].as_array().unwrap()[..12].iter().map(|x| x.as_f64().unwrap()).sum();
    assert!((ms - 1000.0).abs() < 0.1, "{ms}");
    assert_eq!(v.clips, vec![sheet::ClipOut { name: "idle".into(), frames: 12, fps: 12.0, duration_ms: 1000.0, looped: true }, sheet::ClipOut { name: "jump".into(), frames: 12, fps: 12.0, duration_ms: 1000.0, looped: false }]);
    let (w, h) = sh.size();
    assert_eq!(png_size(&sh.baked), (w as u32, h as u32));
    assert_eq!(png_size(&sh.normal), png_size(&sh.albedo));
    assert_eq!(e.section_state("model"), "checked");
    assert_eq!(e.section_state("clip:jump"), "checked");
    assert!(e.job.as_ref().unwrap().stages.iter().take(3).all(|s| s.status == Status::Done));
}

#[test]
fn output_fps_is_sampled_from_sixty() {
    assert_eq!(sheet::sample(60, 12, true), (0..12).map(|i| i * 5).collect::<Vec<_>>());
    // a clip that plays once ends on its last engine frame
    assert_eq!(*sheet::sample(60, 12, false).last().unwrap(), 59);
    // fps that does not divide 60: 1 s keeps 7 frames of 1000 / 7 ms
    let s = sheet::sample(60, 7, true);
    assert_eq!(s.len(), 7);
    assert!((sheet::frame_ms(60, 7) * 7.0 - 1000.0).abs() < 1e-6);
    assert!(s.windows(2).all(|w| w[1] > w[0]));
    assert_eq!(sheet::sample(60, 60, true).len(), 60);
    // at most 64 frames per clip and direction; the clip keeps its length
    assert_eq!(sheet::sample(600, 60, true).len(), 64);
    assert!((sheet::frame_ms(600, 64) * 64.0 - 10000.0).abs() < 1e-6);
    assert_eq!(sheet::sample(3, 1, true), vec![0]);
    assert_eq!(sheet::dir_key(90.0), "w");
    assert_eq!(sheet::dir_key(22.4), "a22");
}

#[test]
fn directions_differ_and_follow_the_angles() {
    let e = built();
    let (asset, _, mut s, _) = e.render_input().unwrap();
    s.clips.clear();
    s.angles = vec![0.0, 90.0, 270.0];
    let sh = sheet::render(&asset, &s, &|| false).unwrap();
    assert_eq!(sh.frames, 3);
    assert_eq!(sh.meta["tags"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["idle_s", "idle_w", "idle_e"]);
}

#[test]
fn invalid_agent_output_fails_the_stage_and_keeps_the_last_good_asset() {
    let mut e = project();
    let job = e.start(&Ask::Build).unwrap();
    assert!(stage(&mut e, job.id, "model", &fx("frog-model")).ok);
    let good = e.asset.clone();
    let rev = e.rev;
    // the clip the stage is for is missing
    let r = stage(&mut e, job.id, "clip:idle", &fx("frog-model"));
    assert!(!r.ok && r.errors.iter().any(|d| d.code == "clip.missing"), "{:?}", r.errors);
    // a shape on a bone that does not exist
    let mut bad = fx("frog-idle");
    bad["shapes"][0]["bone"] = json!("nope");
    let r = e.submit(job.id, "clip:idle", &bad);
    assert!(!r.ok && r.errors.iter().any(|d| d.code == "asset.shape"));
    // not an asset at all
    assert!(!e.submit(job.id, "clip:idle", &json!({ "hello": 1 })).ok);
    // a clip of the wrong length
    let mut long = fx("frog-idle");
    long["clips"]["idle"]["duration"] = json!(1.5);
    let r = e.submit(job.id, "clip:idle", &long);
    assert!(r.errors.iter().any(|d| d.code == "clip.length"), "{:?}", r.errors);
    // a clip stage that also changes the model is out of scope
    let mut wide = fx("frog-idle");
    wide["materials"]["coat"]["color"] = json!("#ff0000");
    let r = e.submit(job.id, "clip:idle", &wide);
    assert!(r.errors.iter().any(|d| d.code == "job.scope"), "{:?}", r.errors);
    assert_eq!((e.asset.clone(), e.rev), (good.clone(), rev));
    e.fail(job.id, "clip:idle", "the agent's asset is not valid", r.errors);
    assert!(e.job.as_ref().unwrap().finished());
    assert_eq!(e.asset, good);
    // a retry continues from the first stage that is not done: the model is not asked for again
    let again = e.start(&Ask::Build).unwrap();
    assert_eq!(again.stages.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["clip:idle", "clip:jump", "render"]);
}

#[test]
fn cancel_keeps_finished_stages_and_versions() {
    let mut e = built();
    let v1 = e.versions.clone();
    e.settings.clips.push(ClipSpec { id: "wave".into(), ..Default::default() });
    let job = e.start(&Ask::Build).unwrap();
    assert_eq!(job.stages.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["clip:wave", "render"]);
    e.begin(job.id, "clip:wave").unwrap();
    let head = e.asset.clone();
    assert!(e.cancel());
    // a result that arrives after the cancel is not taken
    let mut late = fx("frog-full");
    late["clips"]["wave"] = late["clips"]["idle"].clone();
    assert!(!e.submit(job.id, "clip:wave", &late).ok);
    assert_eq!(e.asset, head);
    assert_eq!(e.versions, v1);
    assert!(e.running().is_none());
    assert_eq!(e.section_state("clip:jump"), "checked");
}

#[test]
fn a_late_stage_does_not_overwrite_a_newer_studio_edit() {
    let mut e = built();
    let job = e.start(&Ask::Fix { scope: Some(vec!["clip:jump".into()]) }).unwrap();
    let base = e.begin(job.id, "fix").unwrap().unwrap();
    // the user moves the landing key in the studio while the agent works
    let mut studio = base.clone();
    studio["clips"]["jump"]["keys"][4]["pose"]["root"]["stretch"] = json!(0.7);
    e.edit(&studio, Some(&base)).unwrap();
    let rev = e.rev;
    let r = e.submit(job.id, "fix", &fx("frog-heavy"));
    assert!(!r.ok && r.errors.iter().any(|d| d.code == "job.stale"), "{:?}", r.errors);
    assert_eq!(r.stale, ["clip:jump"]);
    assert_eq!(e.asset.as_ref().unwrap()["clips"]["jump"]["keys"][4]["pose"]["root"]["stretch"], json!(0.7));
    assert_eq!(e.rev, rev);
    assert_eq!(e.section_state("clip:jump"), "edited");
    // a sheet rendered from the older asset does not become a version either
    let (asset, doc, s, old_rev) = e.render_input().unwrap();
    let sh = sheet::render(&asset, &s, &|| false).unwrap();
    e.edit(&fx("frog-full"), None).unwrap();
    assert!(e.add_version(old_rev, &doc, &s, sh.clips, "late", 0, "w").is_err());
    assert_eq!(e.versions.len(), 1);
}

#[test]
fn a_fix_changes_only_the_jump_clip_and_makes_a_new_version() {
    let mut e = built();
    let idle = hash(&section(e.asset.as_ref().unwrap(), "clip:idle"));
    let model = e.checked.model.clone();
    // "make the landing heavier", with no node selected: any section may change, the actual change decides
    let job = e.start(&Ask::Fix { scope: None }).unwrap();
    let r = stage(&mut e, job.id, "fix", &fx("frog-heavy"));
    assert!(r.ok, "{:?}", r.errors);
    assert_eq!(r.changed, ["clip:jump"]);
    assert_eq!(hash(&section(e.asset.as_ref().unwrap(), "clip:idle")), idle);
    assert_eq!(e.checked.model, model);
    let (v2, _) = render(&mut e, "heavier landing");
    assert_eq!(v2.n, 2);
    assert_ne!(e.versions[0].snapshot, v2.snapshot);
    // a fix that changes nothing fails
    let job = e.start(&Ask::Fix { scope: None }).unwrap();
    assert!(stage(&mut e, job.id, "fix", &fx("frog-heavy")).errors.iter().any(|d| d.code == "job.nochange"));
    e.cancel();
    // versions can be compared and restored: v1 brings back the first jump
    e.restore(1).unwrap();
    assert_eq!(hash(e.asset.as_ref().unwrap()), e.versions[0].snapshot);
    assert_eq!(e.summary()["pending"]["asset"], json!(true));
}

#[test]
fn camera_and_output_changes_only_render_again() {
    let mut e = built();
    let rev = e.rev;
    e.settings.elev = 0.0;
    e.settings.angles = vec![90.0, 270.0];
    e.settings.height = 32;
    e.settings.clips[0].fps = Some(8);
    assert_eq!(e.summary()["pending"], json!({ "asset": false, "settings": true }));
    let job = e.start(&Ask::Render).unwrap();
    assert_eq!(job.stages.len(), 1);
    assert_eq!(e.rev, rev);
    let (v, sh) = render(&mut e, "side");
    assert_eq!((sh.w, sh.frames), (32, 2 * 8 + 2 * 12));
    assert_eq!(v.snapshot, e.versions[0].snapshot);
    assert_eq!(e.snapshots.len(), 1);
    // a new length is applied without the agent: pose times are scaled
    e.settings.clips[1].sec = Some(1.5);
    e.start(&Ask::Render).unwrap();
    let jump = &e.asset.as_ref().unwrap()["clips"]["jump"];
    assert!((clip_seconds(jump) - 1.5).abs() < 1e-3);
    assert!((jump["keys"][3]["t"].as_f64().unwrap() - 0.825).abs() < 1e-3);
    assert_eq!(e.section_state("clip:jump"), "checked");
    let (_, sh) = render(&mut e, "longer jump");
    assert_eq!(sh.clips[1].frames, 18);
    assert_eq!(sh.clips[1].duration_ms, 1500.0);
}

#[test]
fn no_clips_makes_a_still_per_direction() {
    let mut e = Engine::new();
    e.configure(Request { prompt: "a crate".into(), refs: vec![], concept: Some("k".into()) }, RenderSettings { height: 32, ..Default::default() }).unwrap();
    let job = e.start(&Ask::Build).unwrap();
    assert_eq!(job.stages.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["model", "render"]);
    assert!(stage(&mut e, job.id, "model", &fx("frog-model")).ok);
    let (_, sh) = render(&mut e, "still");
    assert_eq!(sh.frames, 8);
    assert!(sh.meta["tags"].as_array().unwrap().iter().all(|t| t["from"] == t["to"] && t["name"].as_str().unwrap().starts_with("idle_")));
}

#[test]
fn bad_input_is_refused_before_any_work() {
    let mut e = Engine::new();
    assert!(e.configure(Request::default(), RenderSettings { height: 4, ..Default::default() }).is_err());
    assert!(e.configure(Request::default(), RenderSettings { angles: vec![], ..Default::default() }).is_err());
    assert!(e.configure(Request::default(), RenderSettings { clips: vec![ClipSpec { id: "Bad Id".into(), ..Default::default() }], ..Default::default() }).is_err());
    assert!(e.configure(Request::default(), RenderSettings { clips: vec![ClipSpec { id: "a".into(), fps: Some(120), ..Default::default() }], ..Default::default() }).is_err());
    e.configure(Request::default(), RenderSettings::default()).unwrap();
    // no image chosen
    assert!(e.start(&Ask::Build).is_err());
    assert!(e.start(&Ask::Render).is_err());
    assert!(e.start(&Ask::Fix { scope: None }).is_err());
}

fn temp(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("zpx-test-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

#[test]
fn save_reopen_and_export_keep_the_edit() {
    let mut e = built();
    // studio: the landing key of the jump
    let base = e.asset.clone().unwrap();
    let mut edited = base.clone();
    edited["clips"]["jump"]["keys"][4]["pose"]["root"]["stretch"] = json!(0.6);
    e.edit(&edited, Some(&base)).unwrap();
    assert_eq!(e.summary()["pending"]["asset"], json!(true));
    let (v2, sh2) = render(&mut e, "studio edit");
    // the asset folder, as the app writes it: the board's doc and images, the engine asset, the versions' assets
    let root = temp("reopen");
    let dir = root.join("characters").join("frog");
    let doc = json!({ "brief": e.request.prompt, "versions": [{ "n": 1 }, { "n": 2 }] });
    let images = json!({ "w:c1-1": { "file": "refs/w_c1-1.png" } });
    folder::write_asset(&dir, &doc, &images, &e).unwrap();
    assert!(dir.join("frog.zpa.json").is_file());
    assert!(dir.join("versions/v1/asset.zpa.json").is_file() && dir.join("versions/v2/asset.zpa.json").is_file());
    let pipeline: Value = serde_json::from_str(&std::fs::read_to_string(dir.join(folder::ASSET_FILE)).unwrap()).unwrap();
    assert!(pipeline["engine"].get("asset").is_none() && pipeline["engine"].get("snapshots").is_none(), "the asset and the snapshots have their own files");
    // the folder is found as an asset of the project, wherever the project is
    folder::open_project(&root).unwrap();
    let list = folder::list_assets(&root);
    assert_eq!(list.iter().map(|a| a.rel.as_str()).collect::<Vec<_>>(), vec!["characters/frog"]);
    // the overview card: the last version and the model, read without opening the asset
    let c = &list[0].card;
    assert_eq!((c.version, c.versions, c.model), (Some(2), 2, true));
    let back = folder::read_asset(&dir).unwrap();
    assert_eq!((back.doc, back.images), (doc, images));
    let mut again = back.engine;
    assert_eq!(again.asset, e.asset);
    assert_eq!(again.versions, e.versions);
    assert_eq!(again.snapshots, e.snapshots);
    assert_eq!(again.request.concept.as_deref(), Some("w:c1-1"));
    assert_eq!(again.asset.as_ref().unwrap()["clips"]["jump"]["keys"][4]["pose"]["root"]["stretch"], json!(0.6));
    // the reopened project renders the same sheet for the version
    let (asset, s, v) = again.version_input(2).unwrap();
    assert_eq!(v, v2);
    assert!(sheet::render(&asset, &s, &|| false).unwrap().baked == sh2.baked);
    // and the two versions differ where the landing is
    let (a1, s1, _) = again.version_input(1).unwrap();
    assert!(sheet::render(&a1, &s1, &|| false).unwrap().baked != sh2.baked);
    // what the exporter reads from the stored sheet: every animation with its direction, frames, time and loop
    let again_sheet = sheet::render(&asset, &s, &|| false).unwrap();
    let tags = again_sheet.meta["tags"].as_array().unwrap();
    let jump_w = tags.iter().find(|t| t["name"] == "jump_w").unwrap();
    assert_eq!((jump_w["dir"].as_str(), jump_w["angle"].as_f64(), jump_w["fps"].as_f64(), jump_w["loop"].as_bool()), (Some("w"), Some(90.0), Some(12.0), Some(false)));
    let (from, to) = (jump_w["from"].as_u64().unwrap() as usize, jump_w["to"].as_u64().unwrap() as usize);
    assert_eq!(to - from + 1, 12);
    let ms: f64 = (from..=to).map(|i| again_sheet.meta["ms"][i].as_f64().unwrap()).sum();
    assert!((ms - 1000.0).abs() < 0.1);
    assert_eq!(tags.iter().find(|t| t["name"] == "idle_s").unwrap()["loop"], json!(true));
    // dropping a version frees its snapshot
    again.drop_version(1);
    assert_eq!(again.snapshots.len(), 1);
    // a dropped version leaves the folder with its images
    folder::write_asset(&dir, &json!({ "versions": [{ "n": 2 }] }), &json!({}), &again).unwrap();
    assert!(!dir.join("versions/v1").exists() && dir.join("versions/v2").exists());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn project_folders_and_their_files() {
    let root = temp("project");
    std::fs::create_dir_all(&root).unwrap();
    // a folder without a project file becomes a project named after it
    let p = folder::open_project(&root).unwrap();
    assert_eq!(p["format"], folder::PROJECT_FORMAT);
    assert_eq!(p["name"], json!(root.file_name().unwrap().to_string_lossy()));
    let mut p2 = p.clone();
    p2["defaults"] = json!({ "height": 48 });
    folder::write_project(&root, &p2).unwrap();
    assert_eq!(folder::open_project(&root).unwrap()["defaults"]["height"], 48);
    // assets anywhere below, but not inside another asset, hidden folders or build folders
    for (rel, e) in [("a", project()), ("m/b", Engine::new()), ("m/b/inner", Engine::new()), (".git/c", Engine::new()), ("node_modules/d", Engine::new())] {
        folder::write_asset(&root.join(rel), &json!({}), &json!({}), &e).unwrap();
    }
    let rels: Vec<String> = folder::list_assets(&root).into_iter().map(|a| a.rel).collect();
    assert_eq!(rels, vec!["a", "m/b"]);
    // an asset with no model has no asset file, and loses it when the model goes
    assert!(!root.join("a/a.zpa.json").exists());
    let mut e = built();
    folder::write_asset(&root.join("a"), &json!({}), &json!({}), &e).unwrap();
    assert!(root.join("a/a.zpa.json").exists());
    e.asset = None;
    folder::write_asset(&root.join("a"), &json!({}), &json!({}), &e).unwrap();
    assert!(!root.join("a/a.zpa.json").exists());
    // a job that was running when the folder was written reads as cancelled
    let mut e = project();
    let job = e.start(&Ask::Build).unwrap();
    e.begin(job.id, "model").unwrap();
    folder::write_asset(&root.join("a"), &json!({}), &json!({}), &e).unwrap();
    assert!(folder::read_asset(&root.join("a")).unwrap().engine.running().is_none());
    // refused: other files and other format versions
    std::fs::write(root.join("a").join(folder::ASSET_FILE), r#"{"format":"zoetropixel-asset","version":99,"doc":{}}"#).unwrap();
    assert!(folder::read_asset(&root.join("a")).is_err());
    std::fs::write(root.join("a").join(folder::ASSET_FILE), "not json").unwrap();
    assert!(folder::read_asset(&root.join("a")).is_err());
    std::fs::write(root.join(folder::PROJECT_FILE), r#"{"format":"zoetropixel","version":6,"doc":{}}"#).unwrap();
    assert!(folder::open_project(&root).is_err());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn standalone_assets_pass_the_same_check() {
    // the built-in assets of the studio are valid input for a project
    for name in ["slime", "swordsman", "wisp"] {
        let a: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/../assets/{name}.zpa.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        assert!(structure(&a).is_ok(), "{name}");
    }
    // every clip of every built-in asset stays in place (the game moves the sprite)
    for name in ["beast", "crustacean", "mech", "slime", "swordsman", "thornbloom", "wisp", "wyvern"] {
        let a: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/../assets/{name}.zpa.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let clips: Vec<String> = a["clips"].as_object().unwrap().keys().cloned().collect();
        let s = RenderSettings { height: 32, angles: vec![0.0], ..Default::default() };
        let found = check_file(&a, &s, &[]);
        assert!(found.iter().all(|d| d.code != "clip.move"), "{name}: {:?} {clips:?}", found.iter().filter(|d| d.code == "clip.move").collect::<Vec<_>>());
    }
    let found = check_file(&fx("frog-full"), &settings(), &["jump".to_string()]);
    assert!(found.iter().all(|d| !d.is_error()), "{found:?}");
    assert!(check_file(&fx("frog-idle"), &settings(), &["jump".to_string()]).iter().any(|d| d.code == "clip.missing"));
    // the contract names what may change
    let mut e = built();
    let job = e.start(&Ask::Fix { scope: Some(vec!["clip:jump".into()]) }).unwrap();
    let c = contract(&e, &job.stages[0], &json!({ "asset": "asset.zpa.json" }), Some("착지를 더 무겁게 해줘"), &[]);
    assert_eq!(c["scope"]["may_change"], json!(["clip:jump"]));
    assert_eq!(c["clips"][1]["id"], "jump");
    assert_eq!(c["feedback"], "착지를 더 무겁게 해줘");
    assert_eq!(settings_of_contract(&c).clips.len(), 2);
}

#[test]
fn review_findings_stay_fixed() {
    // a clip that cannot take its length leaves every clip as it was
    let mut e = built();
    let before = (e.asset.clone(), e.rev);
    e.settings.clips[0].sec = Some(2.0);
    e.settings.clips[1].sec = Some(0.01);
    assert!(e.apply_timing().is_err());
    assert_eq!((e.asset.clone(), e.rev), before);
    // two directions that share a key are refused
    assert!(RenderSettings { angles: vec![0.0, 0.4], ..Default::default() }.validate().is_err());
    // a clip too long to bake is an error, not a crash
    let mut long = fx("frog-full");
    long["clips"]["idle"]["duration"] = json!(1e20);
    assert!(structure(&long).unwrap_err().iter().any(|d| d.code == "clip.length"));
}

#[test]
fn a_clip_that_travels_is_refused() {
    let mut e = project();
    let job = e.start(&Ask::Build).unwrap();
    assert!(stage(&mut e, job.id, "model", &fx("frog-model")).ok);
    assert!(stage(&mut e, job.id, "clip:idle", &fx("frog-idle")).ok);
    // the jump raises the root bone: the sprite would move inside its frame
    let mut moving = fx("frog-full");
    moving["clips"]["jump"]["keys"][3]["pose"]["root"]["pos"] = json!([0.0, 0.5, 0.0]);
    let r = stage(&mut e, job.id, "clip:jump", &moving);
    assert!(!r.ok);
    assert!(r.errors.iter().any(|d| d.code == "clip.move"), "{:?}", r.errors);
    // the same clip with the pose alone passes
    let r = stage(&mut e, job.id, "clip:jump", &fx("frog-full"));
    assert!(r.ok, "{:?}", r.errors);
}
#[test]
fn findings_are_marked_old_when_what_they_checked_changes() {
    let mut e = built();
    let cur = |e: &Engine| (e.report_current("model"), e.report_current("clip:idle"), e.report_current("clip:jump"));
    assert_eq!(cur(&e), (true, true, true));
    // a clip's shown name and the palette do not change a check
    e.settings.clips[0].name = "대기".into();
    e.settings.palette = vec!["#000000".into()];
    assert_eq!(cur(&e), (true, true, true));
    // the frame rate of one clip: only that clip
    e.settings.clips[0].fps = Some(8);
    assert_eq!(cur(&e), (true, false, true));
    // the frame size: every section
    e.settings.height = 32;
    assert_eq!(cur(&e), (false, false, false));
    let s = e.summary();
    assert_eq!(s["model"]["reported"], json!(true));
    assert_eq!(s["model"]["current"], json!(false));
}

#[test]
fn folders_keep_assets_and_move_them() {
    let root = temp("folders");
    std::fs::create_dir_all(&root).unwrap();
    folder::write_asset(&root.join("slime"), &json!({}), &json!({}), &built()).unwrap();
    folder::make_folder(&root, "monster").unwrap();
    folder::make_folder(&root, "deco/tree").unwrap();
    std::fs::create_dir_all(root.join(".git/x")).unwrap();
    assert_eq!(folder::list_folders(&root), vec!["deco", "deco/tree", "monster"]);
    // an asset goes into a folder with its engine asset file
    folder::move_folder(&root, "slime", "monster/slime").unwrap();
    assert!(root.join("monster/slime/slime.zpa.json").is_file());
    assert_eq!(folder::list_assets(&root).iter().map(|a| a.rel.as_str()).collect::<Vec<_>>(), ["monster/slime"]);
    // a new name renames the engine asset file too
    folder::move_folder(&root, "monster/slime", "monster/blob").unwrap();
    assert!(root.join("monster/blob/blob.zpa.json").is_file());
    // a folder moves with what it keeps, and is renamed the same way
    folder::move_folder(&root, "monster", "deco/monster").unwrap();
    assert!(root.join("deco/monster/blob/pipeline.json").is_file());
    folder::move_folder(&root, "deco/monster", "deco/monsters").unwrap();
    // refused: into itself, onto a taken name, into an asset, out of the project, into a missing folder
    assert!(folder::move_folder(&root, "deco", "deco/tree/deco").is_err());
    assert!(folder::move_folder(&root, "deco/tree", "deco/monsters").is_err());
    assert!(folder::move_folder(&root, "deco/tree", "deco/monsters/blob/tree").is_err());
    assert!(folder::move_folder(&root, "deco/tree", "../tree").is_err());
    assert!(folder::move_folder(&root, "deco/tree", "nowhere/tree").is_err());
    assert!(folder::make_folder(&root, "deco/monsters/blob/x").is_err());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_task_does_not_add_particles_or_trails() {
    use zpx_engine::project::new_fx;
    let burst = json!({ "t": 0.1, "n": 4, "material": "spark" });
    let trail = json!({ "bone": "arm", "a": [0, 0, 0], "b": [0, 1, 0], "from": 0, "to": 0.2, "material": "spark" });
    let base = json!({ "clips": { "fire": { "bursts": [burst] } } });
    // kept or removed: taken
    assert!(new_fx(Some(&base), &base).is_empty());
    assert!(new_fx(Some(&base), &json!({ "clips": { "fire": { "bursts": [] } } })).is_empty());
    // added to a clip, changed, or in a new clip: refused, per clip
    let more = json!({ "clips": { "fire": { "bursts": [burst, { "t": 0.3, "n": 2, "material": "dust" }] } } });
    assert_eq!(new_fx(Some(&base), &more).iter().map(|d| d.code.as_str()).collect::<Vec<_>>(), ["job.fx"]);
    assert_eq!(new_fx(Some(&base), &json!({ "clips": { "fire": { "bursts": [{ "t": 0.2, "n": 4, "material": "spark" }] } } })).len(), 1);
    let new_clip = json!({ "clips": { "fire": { "bursts": [burst] }, "swing": { "trails": [trail] } } });
    let d = new_fx(Some(&base), &new_clip);
    assert_eq!((d.len(), d[0].section.as_str()), (1, "clip:swing"));
    // a new model has nothing to keep
    assert_eq!(new_fx(None, &base).len(), 1);
}
