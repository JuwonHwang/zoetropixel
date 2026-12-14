// Engine projects: one `zpx_engine::project::Engine` per open project file (keyed by the project's work id).
// The board and the studio both read and change a project through these commands; every change is announced
// with a "project-changed" event so each side shows the same state. Rendering and checks run off the UI thread.
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};
use zpx_engine::project::{self, Ask, Engine, RenderSettings, Request, Submit};
use zpx_engine::{sheet, zpx};

struct Entry {
    engine: Engine,
    /// Set by cancel; a running sheet render stops at the next direction.
    cancel: Arc<AtomicBool>,
}
#[derive(Default, Clone)]
pub struct Projects(Arc<Mutex<HashMap<String, Entry>>>);

#[derive(Clone, Serialize)]
struct Changed {
    id: String,
    rev: u64,
    why: String,
}

impl Projects {
    /// The store, also after a panic in another call (the data is plain state; a poisoned lock must not block saving).
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Entry>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn with<T>(&self, id: &str, f: impl FnOnce(&mut Entry) -> Result<T, String>) -> Result<T, String> {
        let mut m = self.lock();
        f(m.get_mut(id).ok_or(format!("project {id} is not open"))?)
    }
}
fn announce(app: &AppHandle, id: &str, rev: u64, why: &str) {
    let _ = app.emit("project-changed", Changed { id: id.to_string(), rev, why: why.to_string() });
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Registers an open project. `engine` is the file's engine section (None starts an empty one).
/// A project that is already registered keeps its state: the same file shown again is the same project.
#[tauri::command]
pub fn project_open(projects: State<Projects>, id: String, engine: Option<Value>) -> Result<Value, String> {
    let mut m = projects.lock();
    if !m.contains_key(&id) {
        let e = match engine {
            Some(v) if !v.is_null() => zpx::engine(&json!({ "engine": v }))?.unwrap_or_else(Engine::new),
            _ => Engine::new(),
        };
        m.insert(id.clone(), Entry { engine: e, cancel: Default::default() });
    }
    Ok(m[&id].engine.summary())
}

#[tauri::command]
pub fn project_close(projects: State<Projects>, id: String) {
    if let Some(e) = projects.lock().remove(&id) {
        e.cancel.store(true, Ordering::Relaxed);
    }
}

/// Writes the project file: the board's snapshot plus this project's engine section (none for voxel and mesh
/// projects, whose id is not registered). Written beside the target and swapped in, so a failed write keeps the file.
#[tauri::command]
pub async fn project_save(projects: State<'_, Projects>, id: Option<String>, path: String, board: String) -> Result<(), String> {
    let engine = match id {
        // an engine project that is not registered would be written without its asset and snapshots
        Some(id) => Some(projects.lock().get(&id).map(|e| e.engine.clone()).ok_or("the engine asset of this project is not loaded, so the file was not written")?),
        None => None,
    };
    blocking(move || crate::write_atomic(&path, zpx::compose(&board, engine.as_ref())?.as_bytes())).await
}

#[tauri::command]
pub fn project_get(projects: State<Projects>, id: String) -> Result<Value, String> {
    projects.with(&id, |e| Ok(e.engine.summary()))
}

/// The editable asset document and the revision it has.
#[tauri::command]
pub fn project_asset(projects: State<Projects>, id: String) -> Result<Value, String> {
    projects.with(&id, |e| Ok(json!({ "rev": e.engine.rev, "asset": e.engine.asset })))
}

/// Sets what was asked for and the sheet settings. Refused with a message when a value is out of range.
#[tauri::command]
pub fn project_configure(app: AppHandle, projects: State<Projects>, id: String, request: Request, settings: RenderSettings) -> Result<Value, String> {
    let s = projects.with(&id, |e| {
        e.engine.configure(request, settings)?;
        Ok(e.engine.summary())
    })?;
    announce(&app, &id, s["rev"].as_u64().unwrap_or(0), "settings");
    Ok(s)
}

#[tauri::command]
pub fn project_start(app: AppHandle, projects: State<Projects>, id: String, ask: Ask) -> Result<Value, String> {
    let (job, rev) = projects.with(&id, |e| {
        let job = e.engine.start(&ask)?;
        e.cancel = Default::default();
        Ok((job, e.engine.rev))
    })?;
    announce(&app, &id, rev, "job");
    serde_json::to_value(&job).map_err(|e| e.to_string())
}

/// Starts a stage: writes the project's current asset and the work contract into the agent's folder.
#[tauri::command]
pub fn project_begin(app: AppHandle, projects: State<Projects>, id: String, job: u64, stage: String, dir: String, files: Value, feedback: Option<String>, marks: Option<Vec<String>>) -> Result<Value, String> {
    let (contract, rev) = projects.with(&id, |e| {
        let head = e.engine.begin(job, &stage)?;
        let st = e.engine.job.as_ref().and_then(|j| j.stages.iter().find(|s| s.id == stage)).cloned().ok_or("no such stage")?;
        let asset = Path::new(&dir).join("asset.zpa.json");
        // the same document again as base.zpa.json: the agent's check compares its work against it
        let base = Path::new(&dir).join("tools").join("base.zpa.json");
        match head {
            Some(a) => {
                let text = serde_json::to_string_pretty(&a).unwrap();
                std::fs::write(&asset, &text).map_err(|e| format!("{}: {e}", asset.display()))?;
                std::fs::write(&base, &text).map_err(|e| format!("{}: {e}", base.display()))?;
            }
            // nothing to start from: a file left by an earlier, unfinished run must not be read as this stage's result
            None => {
                let _ = std::fs::remove_file(&asset);
                let _ = std::fs::remove_file(&base);
            }
        }
        let c = project::contract(&e.engine, &st, &files, feedback.as_deref(), &marks.unwrap_or_default());
        std::fs::write(Path::new(&dir).join("job.json"), serde_json::to_string_pretty(&c).unwrap()).map_err(|e| format!("job.json: {e}"))?;
        Ok((c, e.engine.rev))
    })?;
    announce(&app, &id, rev, "stage");
    Ok(contract)
}

/// Hands in the stage's result: the asset file in the agent's folder. See `Engine::submit`.
#[tauri::command]
pub async fn project_submit(app: AppHandle, projects: State<'_, Projects>, id: String, job: u64, stage: String, dir: String) -> Result<Submit, String> {
    let p = projects.inner().clone();
    let id2 = id.clone();
    let r = blocking(move || {
        let file = Path::new(&dir).join("asset.zpa.json");
        let doc: Result<Value, String> = std::fs::read_to_string(&file).map_err(|_| "asset.zpa.json was not written".to_string()).and_then(|t| serde_json::from_str(t.trim_start_matches('\u{feff}')).map_err(|e| format!("asset.zpa.json is not valid JSON: {e}")));
        p.with(&id2, |e| {
            Ok(match doc {
                Ok(d) => e.engine.submit(job, &stage, &d),
                Err(m) => Submit { errors: vec![zpx_engine::diagnose::Diag::error("asset.file", "", m)], rev: e.engine.rev, ..Default::default() },
            })
        })
    })
    .await?;
    if r.ok {
        announce(&app, &id, r.rev, "asset");
    }
    Ok(r)
}

#[tauri::command]
pub fn project_fail(app: AppHandle, projects: State<Projects>, id: String, job: u64, stage: String, error: String) -> Result<(), String> {
    let rev = projects.with(&id, |e| {
        e.engine.fail(job, &stage, &error, vec![]);
        Ok(e.engine.rev)
    })?;
    announce(&app, &id, rev, "job");
    Ok(())
}

/// Cancels the running job. Stages that finished and every version stay.
#[tauri::command]
pub fn project_cancel(app: AppHandle, projects: State<Projects>, id: String, job: Option<u64>) -> Result<bool, String> {
    let (was, rev) = projects.with(&id, |e| {
        // `job`: cancel only that job. A task that ends late must not cancel the one started after it
        if job.is_some() && e.engine.job.as_ref().map(|j| j.id) != job {
            return Ok((false, e.engine.rev));
        }
        e.cancel.store(true, Ordering::Relaxed);
        Ok((e.engine.cancel(), e.engine.rev))
    })?;
    announce(&app, &id, rev, "job");
    Ok(was)
}

/// An edit from the studio. `base` is the document the editor started from (see `Engine::edit`).
#[tauri::command]
pub async fn project_edit(app: AppHandle, projects: State<'_, Projects>, id: String, asset: String, base: Option<String>, source: Option<String>) -> Result<Value, String> {
    let p = projects.inner().clone();
    let id2 = id.clone();
    let out = blocking(move || {
        let a: Value = serde_json::from_str(&asset).map_err(|e| e.to_string())?;
        let b: Option<Value> = base.and_then(|b| serde_json::from_str(&b).ok());
        p.with(&id2, |e| {
            let merged = e.engine.edit(&a, b.as_ref())?;
            Ok(json!({ "rev": e.engine.rev, "asset": merged }))
        })
    })
    .await?;
    announce(&app, &id, out["rev"].as_u64().unwrap_or(0), source.as_deref().unwrap_or("edit"));
    Ok(out)
}

/// The rest pose in one direction as a PNG, drawn with the given camera and output values (the board shows the
/// model with its current settings, which may be newer than the project's).
#[tauri::command]
pub async fn project_still(projects: State<'_, Projects>, id: String, angle: f32, height: u32, elev: f32, palette: Vec<String>) -> Result<tauri::ipc::Response, String> {
    let doc = projects.with(&id, |e| e.engine.asset.clone().ok_or("there is no model yet".to_string()))?;
    blocking(move || {
        let asset = project::structure(&doc).map_err(|e| e.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join("; "))?;
        let s = RenderSettings { height: height.clamp(project::HEIGHT_RANGE.0, project::HEIGHT_RANGE.1), elev: elev.clamp(-90.0, 90.0), palette: palette.into_iter().filter(|c| project::is_hex(c)).collect(), ..Default::default() };
        let l = zpx_engine::render_still(&asset, &zpx_engine::spec::Style::layered(&asset, &s.style_for(angle)))?;
        Ok(tauri::ipc::Response::new(zpx_engine::export::png_bytes(l.w, l.h, &l.baked)))
    })
    .await
}

/// Blob layout (as engine_render): u32 little-endian length of the JSON, the JSON, then the PNG files.
fn blob(info: Value, pngs: [(&str, &[u8]); 3]) -> Vec<u8> {
    let mut info = info;
    let mut off = 0;
    let mut images = serde_json::Map::new();
    for (n, d) in &pngs {
        images.insert(n.to_string(), json!([off, d.len()]));
        off += d.len();
    }
    info["images"] = Value::Object(images);
    let j = serde_json::to_vec(&info).unwrap();
    let mut out = Vec::with_capacity(4 + j.len() + off);
    out.extend_from_slice(&(j.len() as u32).to_le_bytes());
    out.extend_from_slice(&j);
    for (_, d) in pngs {
        out.extend_from_slice(d);
    }
    out
}

/// Renders the sheet of the current asset with the current settings and records it as a new version.
/// Returns { version, meta } and the baked, albedo and normal sheets. A render whose asset or settings changed
/// meanwhile, or that was cancelled, makes no version.
#[tauri::command]
pub async fn project_render(app: AppHandle, projects: State<'_, Projects>, id: String, note: String, at: u64) -> Result<tauri::ipc::Response, String> {
    let p = projects.inner().clone();
    let id2 = id.clone();
    let (out, rev) = blocking(move || {
        let (asset, doc, settings, rev, cancel) = p.with(&id2, |e| {
            // lengths and loop settings changed in the settings are applied to the clips first
            e.engine.apply_timing()?;
            let (a, d, s, r) = e.engine.render_input()?;
            Ok((a, d, s, r, e.cancel.clone()))
        })?;
        let job_cancelled = || cancel.load(Ordering::Relaxed);
        let sh = sheet::render(&asset, &settings, &job_cancelled)?;
        p.with(&id2, |e| {
            if cancel.load(Ordering::Relaxed) && e.engine.job.as_ref().map(|j| j.cancelled).unwrap_or(false) {
                return Err("cancelled".into());
            }
            let v = e.engine.add_version(rev, &doc, &settings, sh.clips.clone(), &note, at, &id2)?;
            Ok((blob(json!({ "version": v, "meta": sh.meta }), [("baked", &sh.baked), ("albedo", &sh.albedo), ("normal", &sh.normal)]), e.engine.rev))
        })
    })
    .await?;
    announce(&app, &id, rev, "version");
    Ok(tauri::ipc::Response::new(out))
}

/// The sheet of an existing version, rendered again from its asset snapshot and settings (for a file whose
/// sheet image is missing).
#[tauri::command]
pub async fn project_sheet(projects: State<'_, Projects>, id: String, n: u32) -> Result<tauri::ipc::Response, String> {
    let p = projects.inner().clone();
    blocking(move || {
        let (asset, settings, v) = p.with(&id, |e| e.engine.version_input(n))?;
        let sh = sheet::render(&asset, &settings, &|| false)?;
        Ok(tauri::ipc::Response::new(blob(json!({ "version": v, "meta": sh.meta }), [("baked", &sh.baked), ("albedo", &sh.albedo), ("normal", &sh.normal)])))
    })
    .await
}

#[tauri::command]
pub fn project_restore(app: AppHandle, projects: State<Projects>, id: String, n: u32) -> Result<Value, String> {
    let s = projects.with(&id, |e| {
        e.engine.restore(n)?;
        Ok(e.engine.summary())
    })?;
    announce(&app, &id, s["rev"].as_u64().unwrap_or(0), "restore");
    Ok(s)
}

#[tauri::command]
pub fn project_drop_version(app: AppHandle, projects: State<Projects>, id: String, n: u32) -> Result<(), String> {
    let rev = projects.with(&id, |e| {
        e.engine.drop_version(n);
        Ok(e.engine.rev)
    })?;
    announce(&app, &id, rev, "version");
    Ok(())
}

/// Path of this program: `<path> --zpx <command>` runs the engine's command line (the agent's checks and previews).
#[tauri::command]
pub fn project_tool() -> Result<String, String> {
    std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).map_err(|e| e.to_string())
}
