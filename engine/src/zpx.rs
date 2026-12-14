// Project file (.zpx): one JSON document { format, version, savedAt, doc, assets, engine }.
// `doc` and `assets` belong to the board (settings, chat, candidate and sheet images as data URLs); `engine` is the
// state of the engine pipeline (project.rs). Images are referred to by their key in `assets`, never by a path,
// so a file that is moved or copied opens the same.
use crate::project::{Engine, SCHEMA};
use serde_json::Value;

pub const FORMAT: &str = "zoetropixel";
/// Bump when the saved shape changes and add a step to `migrate`.
/// 2: version sheets wrap into rows. 3: the 3D method (voxel | mesh). 4: reference images, own images, plan.
/// 5: the engine pipeline: doc.method may be "engine", and the top-level `engine` section holds the asset,
///    the request, the sheet settings and the versions' asset snapshots.
pub const VERSION: u64 = 5;

/// Brings an older file to the current shape. Files of the voxel and mesh pipelines keep everything they have
/// (model.mjs source, versions, images); they get no `engine` section and keep using the earlier pipeline.
pub fn migrate(x: &mut Value) {
    let v = x.get("version").and_then(|v| v.as_u64()).unwrap_or(1);
    if v < 3 {
        if let Some(d) = x.get_mut("doc").and_then(|d| d.as_object_mut()) {
            d.entry("method").or_insert(Value::String("voxel".into()));
        }
    }
    if v < VERSION {
        x["version"] = Value::from(VERSION);
    }
}

/// Parses and migrates a project file. Refuses files of a newer app, which may hold fields this one would drop.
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

/// The engine state of a parsed file (None for voxel and mesh projects).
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
