// Pipeline tests: a build from stand-in agent output through save, reopen, studio edit, fix, re-render and export.
// The asset documents in tests/fixtures/engine stand for what the agent writes after each stage.
use serde_json::{json, Value};
use zpx_engine::project::*;
use zpx_engine::{sheet, zpx};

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
    // the board's part of the file, as the app writes it
    let board = json!({ "format": "zoetropixel", "version": 4, "savedAt": 5, "doc": { "method": "engine", "brief": e.request.prompt, "versions": [{ "n": 1 }, { "n": 2 }] }, "assets": { "w:c1-1": { "url": "data:image/png;base64,AAAA" } } }).to_string();
    let text = zpx::compose(&board, Some(&e)).unwrap();
    // the file is self-contained: opening the text from any path gives the same project
    let x = zpx::parse(&text, "/elsewhere/frog.zpx").unwrap();
    assert_eq!(x["version"], 6);
    let mut again = zpx::engine(&x).unwrap().unwrap();
    assert_eq!(again.asset, e.asset);
    assert_eq!(again.versions, e.versions);
    assert_eq!(again.request.concept.as_deref(), Some("w:c1-1"));
    assert!(x["assets"].get(again.request.concept.as_ref().unwrap()).is_some());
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
}

#[test]
fn older_project_files_become_engine_projects() {
    // a mesh project of format 5: it becomes an engine project that stands before the model step
    let v5 = json!({ "format": "zoetropixel", "version": 5, "savedAt": 7, "doc": {
        "method": "mesh", "modelSrc": "export default function build(k) {}", "model": { "parts": [] }, "fitHeight": 32, "fitCells": 64, "cell": { "w": 40, "h": 40 }, "renderer": "app", "renderOpt": {}, "light": [0, 0, 1],
        "voxel": true, "phase": "sprite", "agentSession": "s1", "src": { "method": "plan", "height": "user" },
        "prompt": "a slime", "style": "pixel", "height": 32, "elev": 30, "angles": [0, 90], "anims": ["walk"], "frames": { "fps": 8, "per": {} }, "palette": { "id": "p", "colors": ["#000000"] },
        "cands": [0, 1, 2], "concept": 1, "mine": [2], "verSeq": 3, "versions": [{ "n": 1, "src": "w:v1" }, { "n": 3, "src": "w:v3" }], "current": 3 },
        "assets": { "w:v1": { "url": "data:x", "meta": { "w": 8, "h": 8, "frames": 1 } }, "w:v3": { "url": "data:y", "meta": { "w": 8, "h": 8, "frames": 1 } } } });
    let x = zpx::parse(&v5.to_string(), "a.zpx").unwrap();
    assert_eq!(x["version"], 6);
    let d = &x["doc"];
    assert_eq!(d["method"], "engine");
    for k in ["modelSrc", "model", "fitHeight", "fitCells", "cell", "renderer", "renderOpt", "light", "agentSession"] {
        assert!(d.get(k).is_none(), "{k} is dropped");
    }
    assert!(d["src"].get("method").is_none());
    assert_eq!(d["src"]["height"], "user");
    assert_eq!(d["voxel"], false);
    assert_eq!(d["phase"], "pick");
    assert_eq!(d["candSel"], 1, "the chosen candidate is selected for Start");
    assert_eq!(d["plan"], json!({ "at": 7, "quotes": [] }));
    // what the user made stays
    for k in ["prompt", "style", "height", "elev", "angles", "anims", "frames", "palette", "cands", "concept", "mine", "versions", "current"] {
        assert_eq!(d[k], v5["doc"][k], "{k} is kept");
    }
    assert_eq!(x["assets"], v5["assets"]);
    // the engine section has no asset and no versions; the next version is numbered after the kept ones
    let mut e = zpx::engine(&x).unwrap().unwrap();
    assert!(e.asset.is_none() && e.versions.is_empty());
    assert_eq!(e.ver_seq, 3);
    let (rev, s) = (e.rev, e.settings.clone());
    let v = e.add_version(rev, &json!({}), &s, vec![], "", 0, "w").unwrap();
    assert_eq!((v.n, v.sheet.as_str()), (4, "w:v4"));
    // a file from before the method field, with no candidates
    let v1 = json!({ "format": "zoetropixel", "doc": { "modelSrc": "x" } });
    let y = zpx::parse(&v1.to_string(), "b.zpx").unwrap();
    assert_eq!(y["doc"]["method"], "engine");
    assert!(y["doc"]["phase"].is_null() && y["doc"]["candSel"].is_null());
    assert!(y["doc"].get("modelSrc").is_none());
    // an engine project of format 5 keeps its doc and its engine section
    let mut e5 = project();
    e5.ver_seq = 2;
    let text5 = zpx::compose(&json!({ "doc": { "method": "engine", "voxel": true, "phase": "sprite" } }).to_string(), Some(&e5)).unwrap();
    let mut old: Value = serde_json::from_str(&text5).unwrap();
    old["version"] = json!(5);
    let z = zpx::parse(&old.to_string(), "h.zpx").unwrap();
    assert_eq!(z["version"], 6);
    assert_eq!(z["doc"], old["doc"]);
    assert_eq!(z["engine"], old["engine"]);
    // refused: a newer format, another kind of file, a broken engine section
    assert!(zpx::parse(&json!({ "format": "zoetropixel", "version": 7, "doc": {} }).to_string(), "c.zpx").unwrap_err().contains("newer"));
    assert!(zpx::parse("{\"name\":\"slime\"}", "d.zpx").is_err());
    assert!(zpx::parse("not json", "e.zpx").is_err());
    assert!(zpx::parse(&json!({ "format": "zoetropixel", "version": 6, "doc": {}, "engine": { "versions": 3 } }).to_string(), "f.zpx").is_err());
    // a job that was running when the file was written reads as cancelled
    let mut e = project();
    let job = e.start(&Ask::Build).unwrap();
    e.begin(job.id, "model").unwrap();
    let text = zpx::compose(&json!({ "doc": { "method": "engine" } }).to_string(), Some(&e)).unwrap();
    let back = zpx::engine(&zpx::parse(&text, "g.zpx").unwrap()).unwrap().unwrap();
    assert!(back.running().is_none());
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
    e.asset.as_mut().unwrap()["clips"]["jump"]["hitstops"] = json!([{ "t": 0.5, "dur": 0.3 }]);
    let with_stop = (e.asset.clone(), e.rev);
    e.settings.clips[0].sec = Some(2.0);
    e.settings.clips[1].sec = Some(0.1);
    assert!(e.apply_timing().is_err());
    assert_eq!((e.asset.clone(), e.rev), with_stop);
    assert_ne!(before.0, e.asset);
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
