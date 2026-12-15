// Game files from a version sheet (engine/src/game_export.rs). Carried over from tests/exporters.test.mjs.
use serde_json::{json, Value};
use zpx_engine::game_export::{self as gx, Dir, Meta, Sheet};

fn meta(v: Value) -> Meta {
    serde_json::from_value(v).unwrap()
}
fn dirs(v: &[&str]) -> Vec<Dir> {
    v.iter().map(|s| Dir::Same(s.to_string())).collect()
}
fn names(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}
// four 2×1 frames in one row: idle_s (0–1), idle_w (2), walk_s (3)
fn sheet() -> Sheet {
    let (w, frames) = (2, 4);
    let mut rgba = vec![0u8; w * frames * 4];
    let mut put = |f: usize, x: usize, c: [u8; 4]| rgba[(f * w + x) * 4..(f * w + x) * 4 + 4].copy_from_slice(&c);
    put(0, 0, [255, 0, 0, 255]);
    put(1, 1, [0, 0, 255, 128]);
    put(2, 0, [255, 0, 0, 255]);
    put(3, 1, [0, 255, 0, 255]);
    Sheet { meta: meta(json!({ "w": 2, "h": 1, "frames": 4, "ms": [100, 120, 100, 80], "tags": [{ "name": "idle_s", "from": 0, "to": 1 }, { "name": "idle_w", "from": 2, "to": 2 }, { "name": "walk_s", "from": 3, "to": 3 }] })), rgba }
}
fn tags(s: &gx::Selection) -> Vec<(String, usize, usize)> {
    s.tags.iter().map(|t| (t.name.clone(), t.from, t.to)).collect()
}
fn t(n: &str, a: usize, b: usize) -> (String, usize, usize) {
    (n.to_string(), a, b)
}

#[test]
fn picks_frames_in_the_chosen_order_and_numbers_tags_again() {
    let sel = gx::pick(&sheet().meta, &names(&["walk", "idle"]), &dirs(&["s", "w", "n", "e"]));
    assert_eq!(sel.frames.iter().map(|f| f.src).collect::<Vec<_>>(), [3, 0, 1, 2]);
    assert_eq!(tags(&sel), [t("walk_s", 0, 0), t("idle_s", 1, 2), t("idle_w", 3, 3)]);
    // a direction off the compass (75°) gets the name it is exported under
    let mut m = sheet().meta;
    m.tags = serde_json::from_value(json!([{ "name": "walk_a75", "from": 0, "to": 1 }, { "name": "walk_a285", "from": 2, "to": 2 }])).unwrap();
    let named = vec![Dir::Named { key: "a75".into(), name: "w".into() }, Dir::Named { key: "a285".into(), name: "e".into() }];
    assert_eq!(tags(&gx::pick(&m, &names(&["walk"]), &named)), [t("walk_w", 0, 1), t("walk_e", 2, 2)]);
    // no motions: one still frame per direction, tagged by the direction
    let still = gx::pick(&sheet().meta, &[], &dirs(&["w", "s"]));
    assert_eq!(still.frames.iter().map(|f| f.src).collect::<Vec<_>>(), [2, 0]);
    assert_eq!(tags(&still), [t("w", 0, 0), t("s", 1, 1)]);
}

#[test]
fn pix_marks_transparent_with_a_dot_and_numbers_tags_from_one() {
    let s = sheet();
    let pix = gx::to_pix(&s, &gx::pick(&s.meta, &names(&["idle"]), &dirs(&["s", "w"]))).unwrap();
    assert_eq!(pix, ["size 2 1", "palette", ". transparent", "a #ff0000", "b #0000ff80", "tag idle_s 1 2", "tag idle_w 3 3", "frame ms=100", "a.", "frame ms=120", ".b", "frame ms=100", "a.", ""].join("\n"));
}

#[test]
fn png_sheet_and_json() {
    let s = sheet();
    let sel = gx::pick(&s.meta, &names(&["walk"]), &dirs(&["s", "sw", "w"]));
    let (w, h, rgba) = gx::strip(&s, &sel, 2);
    assert_eq!((w, h), (4, 2));
    assert_eq!(rgba[(4 + 3) * 4..(4 + 3) * 4 + 4], [0, 255, 0, 255]);
    let j: Value = serde_json::from_str(&gx::sheet_json(&s, &sel, "x.png", None, None)).unwrap();
    assert_eq!(j["frames"], json!([{ "x": 0, "y": 0, "ms": 80 }]));
    assert_eq!(j["image"], "x.png");
    assert!(j.get("pivot").is_none() && j.get("animations").is_none());
}

#[test]
fn gif_is_gif89a_with_the_frame_lengths() {
    let s = sheet();
    let b = gx::to_gif(&s, &gx::pick(&s.meta, &names(&["idle"]), &dirs(&["s", "w"])), 2).unwrap();
    assert_eq!(&b[..6], b"GIF89a");
    assert_eq!(*b.last().unwrap(), 0x3b);
    let mut dec = gif::DecodeOptions::new().read_info(&b[..]).unwrap();
    let mut delays = Vec::new();
    while let Some(f) = dec.read_next_frame().unwrap() {
        delays.push(f.delay);
    }
    assert_eq!(delays, [10, 12, 10]);
}

#[test]
fn godot_sprite_frames() {
    let s = sheet();
    let sel = gx::pick(&s.meta, &names(&["idle", "walk"]), &dirs(&["s", "w"]));
    let tres = gx::to_sprite_frames(&s, &sel, "hero_albedo.png", Some("hero_n.png"));
    assert!(tres.starts_with("[gd_resource type=\"SpriteFrames\" load_steps="));
    assert!(tres.contains("path=\"hero_albedo.png\""));
    assert!(tres.contains("normal_texture = ExtResource(\"2\")"));
    assert_eq!(tres.matches("type=\"AtlasTexture\"").count(), sel.frames.len());
    assert!(tres.contains("region = Rect2(2, 0, 2, 1)"));
    let anims: Vec<&str> = tres.split("\"name\": &\"").skip(1).map(|x| x.split('"').next().unwrap()).collect();
    assert_eq!(anims, ["idle_s", "idle_w", "walk_s"]);
    // idle_s: 100 ms and 120 ms → speed 10, the second frame 1.2 times as long
    assert!(tres.contains("\"duration\": 1.2,"));
    assert!(tres.contains("\"speed\": 10\n"));
    assert!(!gx::to_sprite_frames(&s, &sel, "hero.png", None).contains("normal_texture"));
}

#[test]
fn wrapped_sheets_are_read_and_written_in_rows() {
    // 300 frames of 40 px: the stored sheet wraps after 204 columns, and so does the export
    let (w, h, n) = (40usize, 1usize, 300usize);
    let cols = zpx_engine::sheet::pack_cols(w, n);
    assert_eq!(cols, 8192 / 40);
    let mut rgba = vec![0u8; cols * w * n.div_ceil(cols) * h * 4];
    // frame 250 is in the second row, column 46: its first pixel is red
    let (fx, fy) = ((250 % cols) * w, (250 / cols) * h);
    let o = (fy * cols * w + fx) * 4;
    rgba[o..o + 4].copy_from_slice(&[255, 0, 0, 255]);
    let s = Sheet { meta: meta(json!({ "w": w, "h": h, "frames": n, "cols": cols, "tags": [{ "name": "walk_s", "from": 0, "to": n - 1 }] })), rgba };
    let sel = gx::pick(&s.meta, &names(&["walk"]), &dirs(&["s"]));
    let (sw, _, out) = gx::strip(&s, &sel, 1);
    assert_eq!(sw, cols * w);
    assert_eq!(out[o..o + 4], [255, 0, 0, 255]);
    // the Godot regions follow the rows of the exported sheet
    assert!(gx::to_sprite_frames(&s, &sel, "a.png", None).contains(&format!("region = Rect2({fx}, {fy}, {w}, {h})")));
}

// a sheet as the engine pipeline stores it: tags carry the angle, the loop setting and the frame rate
fn engine_sheet() -> Sheet {
    let (per, frames) = (3usize, 12usize);
    let tag = |name: &str, i: usize, angle: u32, looped: bool| json!({ "name": name, "from": i * per, "to": i * per + per - 1, "angle": angle, "clip": name.split('_').next().unwrap(), "dir": name.split('_').nth(1).unwrap(), "loop": looped, "fps": 12 });
    Sheet {
        meta: meta(json!({ "w": 2, "h": 2, "frames": frames, "ms": vec![83.333; frames], "tags": [tag("idle_s", 0, 0, true), tag("idle_w", 1, 90, true), tag("jump_s", 2, 0, false), tag("jump_w", 3, 90, false)] })),
        rgba: vec![0; 2 * frames * 2 * 4],
    }
}

#[test]
fn json_of_an_engine_version_has_direction_frames_fps_length_and_loop() {
    let s = engine_sheet();
    let j: Value = serde_json::from_str(&gx::sheet_json(&s, &gx::pick(&s.meta, &names(&["idle", "jump"]), &dirs(&["s", "w"])), "frog.png", None, None)).unwrap();
    assert_eq!(j["directions"], json!([{ "key": "s", "angle": 0 }, { "key": "w", "angle": 90 }]));
    assert_eq!(j["animations"].as_array().unwrap().len(), 4);
    assert_eq!(j["animations"][3], json!({ "name": "jump_w", "clip": "jump", "direction": "w", "angle": 90, "from": 9, "to": 11, "frames": 3, "fps": 12, "durationMs": 250, "loop": false }));
    assert_eq!(j["animations"][0]["loop"], true);
    assert_eq!(j["frames"].as_array().unwrap().len(), 12);
    assert_eq!(j["tags"][2], json!({ "name": "jump_s", "from": 6, "to": 8 }));
    let one: Value = serde_json::from_str(&gx::sheet_json(&s, &gx::pick(&s.meta, &names(&["jump"]), &dirs(&["w"])), "frog.png", None, None)).unwrap();
    assert_eq!(one["animations"], json!([{ "name": "jump_w", "clip": "jump", "direction": "w", "angle": 90, "from": 0, "to": 2, "frames": 3, "fps": 12, "durationMs": 250, "loop": false }]));
    // a still: one frame per direction, no playback
    let still: Value = serde_json::from_str(&gx::sheet_json(&s, &gx::pick(&s.meta, &[], &dirs(&["s", "w"])), "frog.png", None, None)).unwrap();
    let a: Vec<(Value, Value, Value, Value)> = still["animations"].as_array().unwrap().iter().map(|a| (a["name"].clone(), a["frames"].clone(), a["fps"].clone(), a["loop"].clone())).collect();
    assert_eq!(a, [(json!("s"), json!(1), json!(0), json!(false)), (json!("w"), json!(1), json!(0), json!(false))]);
    // the maps are named, with the normal map's axes
    let maps: Value = serde_json::from_str(&gx::sheet_json(&s, &gx::pick(&s.meta, &names(&["idle"]), &dirs(&["s"])), "frog.png", Some("frog_albedo.png"), Some("frog_n.png"))).unwrap();
    assert_eq!((maps["albedo"].as_str(), maps["normal"].as_str()), (Some("frog_albedo.png"), Some("frog_n.png")));
    assert!(maps["normalSpace"].is_string());
}

#[test]
fn godot_motion_that_plays_once_does_not_loop() {
    let s = engine_sheet();
    let tres = gx::to_sprite_frames(&s, &gx::pick(&s.meta, &names(&["idle", "jump"]), &dirs(&["s"])), "frog.png", None);
    assert!(tres.contains("\"loop\": true,\n\"name\": &\"idle_s\""));
    assert!(tres.contains("\"loop\": false,\n\"name\": &\"jump_s\""));
}

#[test]
fn engine_sheets_carry_their_origin() {
    let mut s = engine_sheet();
    s.meta.engine = Some(json!({ "pivot": [16, 24.5], "span": 5.25 }));
    let sel = gx::pick(&s.meta, &names(&["idle"]), &dirs(&["s"]));
    let j: Value = serde_json::from_str(&gx::sheet_json(&s, &sel, "frog.png", None, None)).unwrap();
    assert_eq!((j["pivot"].clone(), j["span"].clone()), (json!([16, 24.5]), json!(5.25)));
    assert!(gx::to_sprite_frames(&s, &sel, "frog.png", None).ends_with("\nmetadata/pivot = Vector2(16, 24.5)\n"));
    // a pivot stored as an f32 value is written with its own decimals; entries keep their key order
    s.meta.engine = Some(json!({ "pivot": [16.0, 27.09000015258789], "span": 3.5 }));
    let text = gx::sheet_json(&s, &sel, "frog.png", None, None);
    assert!(text.contains("\"pivot\": [\n\t\t16,\n\t\t27.09\n\t]"), "{}", &text[..300.min(text.len())]);
    assert!(text.contains("{\n\t\t\t\"x\": 0,\n\t\t\t\"y\": 0,\n\t\t\t\"ms\": 83.333\n\t\t}"));
    assert!(gx::to_sprite_frames(&s, &sel, "frog.png", None).ends_with("Vector2(16, 27.09)\n"));
    let plain = engine_sheet();
    let j: Value = serde_json::from_str(&gx::sheet_json(&plain, &gx::pick(&plain.meta, &names(&["idle"]), &dirs(&["s"])), "frog.png", None, None)).unwrap();
    assert!(j.get("pivot").is_none());
}

#[test]
fn one_export_writes_its_files_and_refuses_what_it_cannot_write() {
    let s = sheet();
    let png = zpx_engine::export::png_bytes(8, 1, &s.rgba);
    let (w, h, rgba) = gx::decode_png(&png).unwrap();
    assert_eq!((w, h, &rgba), (8, 1, &s.rgba));
    let req = |kind: &str, extra: Value| -> gx::Request {
        let mut v = json!({ "meta": { "w": 2, "h": 1, "frames": 4, "ms": [100, 120, 100, 80], "tags": [{ "name": "idle_s", "from": 0, "to": 1 }, { "name": "idle_w", "from": 2, "to": 2 }] }, "anims": ["idle"], "dirs": ["s", "w"], "kind": kind, "main": "/out/hero.png" });
        v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        serde_json::from_value(v).unwrap()
    };
    let files = |r: &gx::Request, maps: bool| gx::export(r, rgba.clone(), maps.then(|| rgba.clone()), maps.then(|| rgba.clone())).map(|v| v.into_iter().map(|(p, _)| p).collect::<Vec<_>>());
    assert_eq!(files(&req("png", json!({})), false).unwrap(), ["/out/hero.png", "/out/hero.json"]);
    assert_eq!(files(&req("godot", json!({ "albedo": "/out/hero_albedo.png", "normal": "/out/hero_n.png" })), true).unwrap(), ["/out/hero_albedo.png", "/out/hero_n.png", "/out/hero.png", "/out/hero.tres"]);
    assert_eq!(files(&req("gif", json!({ "main": "/out/hero.gif" })), false).unwrap(), ["/out/hero.gif"]);
    // asked for maps the version does not have; no frames match
    assert_eq!(files(&req("png", json!({ "normal": "/out/hero_n.png" })), false).unwrap_err(), gx::NO_MAPS);
    assert_eq!(files(&req("png", json!({ "anims": ["run"] })), false).unwrap_err(), gx::NO_FRAMES);
}

#[test]
fn palette_sample_is_the_figure_cropped_and_drawn_with_the_palette() {
    let fig = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../assets/mech.zpa.json")).unwrap();
    let pal: Vec<String> = ["#1a1c2c", "#b13e53", "#ffcd75", "#38b764", "#41a6f6", "#f4f4f4"].iter().map(|s| s.to_string()).collect();
    let (w, h, rgba) = gx::decode_png(&zpx_engine::preview::palette_sample(&fig, &pal, None).unwrap()).unwrap();
    assert!(w > 8 && h > 8 && w <= 32 && h <= 32, "{w}×{h}");
    // cropped: the first and last rows hold drawn pixels; every drawn color is from the palette
    assert!(rgba[..w * 4].chunks(4).any(|p| p[3] > 0) && rgba[(h - 1) * w * 4..].chunks(4).any(|p| p[3] > 0));
    let hexes: Vec<String> = rgba.chunks(4).filter(|p| p[3] > 0).map(|p| format!("#{:02x}{:02x}{:02x}", p[0], p[1], p[2])).collect();
    assert!(hexes.iter().all(|c| pal.contains(c)), "{:?}", hexes.iter().find(|c| !pal.contains(c)));
    // a seed turns the hues: another image, the same seed the same one
    let a = zpx_engine::preview::palette_sample(&fig, &[], Some(7)).unwrap();
    assert_eq!(a, zpx_engine::preview::palette_sample(&fig, &[], Some(7)).unwrap());
    assert_ne!(a, zpx_engine::preview::palette_sample(&fig, &[], None).unwrap());
}

#[test]
fn a_lit_export_of_a_version_with_fx_writes_the_fx_layers() {
    let s = sheet();
    let req = |kind: &str| -> gx::Request {
        serde_json::from_value(json!({ "meta": { "w": 2, "h": 1, "frames": 4, "ms": [100, 120, 100, 80], "tags": [{ "name": "idle_s", "from": 0, "to": 1 }] }, "anims": ["idle"], "dirs": ["s"], "kind": kind, "main": "/out/hero.png", "albedo": "/out/hero_albedo.png", "normal": "/out/hero_n.png", "fx": "/out/hero_fx.png", "fx_back": "/out/hero_fx-back.png" })).unwrap()
    };
    let px = s.rgba.clone();
    let run = |r: &gx::Request, fx: bool| gx::export_fx(r, px.clone(), Some(px.clone()), Some(px.clone()), fx.then(|| (px.clone(), px.clone())));
    let godot = run(&req("godot"), true).unwrap();
    let paths: Vec<&str> = godot.iter().map(|(p, _)| p.as_str()).collect();
    assert_eq!(paths, ["/out/hero_albedo.png", "/out/hero_n.png", "/out/hero_fx.png", "/out/hero_fx-back.png", "/out/hero.png", "/out/hero.tres", "/out/hero_fx.tres", "/out/hero_fx-back.tres"]);
    // the FX SpriteFrames use their own strip, with the body's animations and no normal map
    let fx_tres = String::from_utf8(godot[6].1.clone()).unwrap();
    assert!(fx_tres.contains("path=\"hero_fx.png\"") && fx_tres.contains("&\"idle_s\"") && !fx_tres.contains("normal_texture"));
    let png = run(&req("png"), true).unwrap();
    let j: Value = serde_json::from_slice(&png.iter().find(|(p, _)| p.ends_with(".json")).unwrap().1).unwrap();
    assert_eq!((j["fx"].as_str(), j["fxBack"].as_str()), (Some("hero_fx.png"), Some("hero_fx-back.png")));
    // asked for FX layers the version does not have
    assert_eq!(run(&req("png"), false).unwrap_err(), gx::NO_FX);
}
