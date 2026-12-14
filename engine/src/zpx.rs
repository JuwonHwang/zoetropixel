// Project file (.zpx): one JSON document { format, version, savedAt, doc, assets, engine }.
// `doc` and `assets` belong to the board (settings, chat, candidate and sheet images as data URLs); `engine` is the
// state of the engine pipeline (project.rs). Images are referred to by their key in `assets`, never by a path,
// so a file that is moved or copied opens the same.
use crate::project::{Engine, SCHEMA};
use serde_json::{json, Value};

pub const FORMAT: &str = "zoetropixel";
/// Bump when the saved shape changes and add a step to `migrate`.
/// 2: version sheets wrap into rows. 3: the 3D method (voxel | mesh). 4: reference images, own images, plan.
/// 5: the engine pipeline: doc.method may be "engine", and the top-level `engine` section holds the asset,
///    the request, the sheet settings and the versions' asset snapshots.
/// 6: the engine is the only 3D method. Files made with the voxel or mesh method become engine projects.
pub const VERSION: u64 = 6;

/// Settings of the earlier methods that the engine does not use.
const OLD_FIELDS: [&str; 8] = ["modelSrc", "model", "fitHeight", "fitCells", "renderer", "renderOpt", "light", "cell"];

/// Brings an older file to the current shape (src/app/files.js migrate does the same conversion when the
/// board opens a file, and also adds a message to the thread; the board reads files itself, so this one serves
/// the tools and tests that read a file in Rust).
/// A file made with the voxel or mesh method becomes an engine project that stands before the model step:
/// the prompt, the images, the chosen candidate, the settings and every version with its sheet images stay,
/// and the model source is dropped. It gets an `engine` section with no asset, whose version counter is the
/// file's last version number, so the versions made later do not take the sheet keys of the kept ones.
pub fn migrate(x: &mut Value) {
    let v = x.get("version").and_then(|v| v.as_u64()).unwrap_or(1);
    if v < 6 {
        let saved = x.get("savedAt").cloned().unwrap_or(Value::from(0));
        let mut last = None;
        if let Some(d) = x.get_mut("doc").and_then(|d| d.as_object_mut()) {
            for k in OLD_FIELDS {
                d.remove(k);
            }
            if d.get("method").and_then(|m| m.as_str()) != Some("engine") {
                d.insert("method".into(), Value::from("engine"));
                d.insert("voxel".into(), Value::Bool(false));
                d.remove("agentSession");
                d.entry("loops").or_insert_with(|| json!({}));
                if let Some(src) = d.get_mut("src").and_then(|s| s.as_object_mut()) {
                    src.remove("method");
                }
                let cands: Vec<Value> = d.get("cands").and_then(|c| c.as_array()).cloned().unwrap_or_default();
                let concept = d.get("concept").cloned().unwrap_or(Value::Null);
                let sel = if !concept.is_null() && cands.contains(&concept) { concept } else { cands.first().cloned().unwrap_or(Value::Null) };
                d.insert("phase".into(), if cands.is_empty() { Value::Null } else { Value::from("pick") });
                d.insert("candSel".into(), sel);
                // The settings of the file are kept as they are: Start does not run a plan over them
                if d.get("plan").map_or(true, |p| p.is_null()) {
                    d.insert("plan".into(), json!({ "at": saved, "quotes": [] }));
                }
                let seq = d.get("verSeq").and_then(|n| n.as_u64()).unwrap_or(0);
                let max = d.get("versions").and_then(|l| l.as_array()).map(|l| l.iter().filter_map(|v| v.get("n").and_then(|n| n.as_u64())).max().unwrap_or(0)).unwrap_or(0);
                last = Some(seq.max(max));
            }
        }
        if let Some(n) = last {
            x["engine"] = json!({ "ver_seq": n });
        }
    }
    if v < VERSION {
        x["version"] = Value::from(VERSION);
    }
}

pub fn parse(text: &str, path: &str) -> Result<Value, String> {
    let mut x: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| format!("{path}: not a project file (.zpx)"))?;
    if x.get("format").and_then(|f| f.as_str()) != Some(FORMAT) || !x.get("doc").map(|d| d.is_object()).unwrap_or(false) {
        return Err(format!("{path}: not a project file (.zpx)"));
    }
    let v = x.get("version").and_then(|v| v.as_u64()).unwrap_or(1);
    if v > VERSION {
        return Err(format!("{path} was saved by a newer version of ZoetroPixel (file format {v}; this app reads up to {VERSION}). Update the app to open it."));
    }
    migrate(&mut x);
    if let Some(e) = x.get("engine").filter(|e| !e.is_null()) {
        engine_of(e).map_err(|e| format!("{path}: the engine section cannot be read: {e}"))?;
    }
    Ok(x)
}

fn engine_of(e: &Value) -> Result<Engine, String> {
    let mut en: Engine = serde_json::from_value(e.clone()).map_err(|e| e.to_string())?;
    if en.schema > SCHEMA {
        return Err(format!("engine section {} is newer than this app reads ({SCHEMA})", en.schema));
    }
    en.schema = SCHEMA;
    // a job cannot outlive the app that ran it: what it committed stays, the rest reads as cancelled
    en.cancel();
    Ok(en)
}

/// The engine state of a parsed file (None for a file with no `engine` section).
pub fn engine(x: &Value) -> Result<Option<Engine>, String> {
    match x.get("engine") {
        Some(e) if !e.is_null() => engine_of(e).map(Some),
        _ => Ok(None),
    }
}

/// The text to save: the board's snapshot with the engine section added and the format version set.
pub fn compose(board: &str, engine: Option<&Engine>) -> Result<String, String> {
    let mut x: Value = serde_json::from_str(board).map_err(|e| format!("snapshot: {e}"))?;
    if !x.is_object() {
        return Err("snapshot: not an object".into());
    }
    x["format"] = Value::String(FORMAT.into());
    x["version"] = Value::from(VERSION);
    match engine {
        Some(e) => x["engine"] = serde_json::to_value(e).map_err(|e| e.to_string())?,
        None => {
            x.as_object_mut().unwrap().remove("engine");
        }
    }
    serde_json::to_string(&x).map_err(|e| e.to_string())
}
