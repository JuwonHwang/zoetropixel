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
use zpx_engine::{folder, sheet};

struct Entry {
    engine: Engine,
    /// The asset folder the project was read from (None until it is first written).
    dir: Option<String>,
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

/// Registers a new project that has no folder yet. A project that is already registered keeps its state.
#[tauri::command]
pub fn project_open(projects: State<Projects>, id: String) -> Result<Value, String> {
    let mut m = projects.lock();
    m.entry(id.clone()).or_insert_with(|| Entry { engine: Engine::new(), dir: None, cancel: Default::default() });
    Ok(m[&id].engine.summary())
}

// ---------- Project folders ----------
/// Opens a folder as a project (its project file is made when there is none) and lists its assets.
#[tauri::command]
pub async fn project_folder_open(dir: String) -> Result<Value, String> {
    blocking(move || {
        let p = Path::new(&dir);
        let project = folder::open_project(p)?;
        Ok(json!({ "project": project, "assets": folder::list_assets(p), "folders": folder::list_folders(p) }))
    })
    .await
}
/// The assets of a project and its folders that keep assets.
#[tauri::command]
pub async fn project_folder_list(dir: String) -> Result<Value, String> {
    blocking(move || {
        let p = Path::new(&dir);
        Ok(json!({ "assets": folder::list_assets(p), "folders": folder::list_folders(p) }))
    })
    .await
}
/// Makes a folder for assets in the project (rel: path from the project folder).
#[tauri::command]
pub async fn project_folder_make(dir: String, rel: String) -> Result<(), String> {
    blocking(move || folder::make_folder(Path::new(&dir), &rel)).await
}
/// Moves or renames an asset or a folder of the project.
#[tauri::command]
pub async fn project_folder_move(dir: String, from: String, to: String) -> Result<(), String> {
    blocking(move || folder::move_folder(Path::new(&dir), &from, &to)).await
}
#[tauri::command]
pub async fn project_folder_save(dir: String, project: Value) -> Result<(), String> {
    blocking(move || folder::write_project(Path::new(&dir), &project)).await
}

/// Reads an asset folder and registers its engine pipeline. Returns { id, doc, images, summary }: `id` is the work id
/// the folder names, or a new one when that id is taken by another folder (a copied asset).
#[tauri::command]
pub async fn asset_open(projects: State<'_, Projects>, dir: String) -> Result<Value, String> {
    let d2 = dir.clone();
    let loaded = blocking(move || folder::read_asset(Path::new(&d2))).await?;
    let mut m = projects.lock();
    let named = loaded.doc.get("workId").and_then(|w| w.as_str()).filter(|w| !w.is_empty()).map(String::from);
    let mut id = named.unwrap_or_else(|| format!("asset-{}", now_ms()));
    if m.get(&id).is_some_and(|e| e.dir.as_deref() != Some(dir.as_str())) {
        let base = id.clone();
        let mut n = 2;
        while m.contains_key(&id) {
            id = format!("{base}-{n}");
            n += 1;
        }
    }
    let summary = loaded.engine.summary();
    m.insert(id.clone(), Entry { engine: loaded.engine, dir: Some(dir), cancel: Default::default() });
    Ok(json!({ "id": id, "doc": loaded.doc, "images": loaded.images, "summary": summary }))
}
fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Writes an asset folder: the board's doc and image list, the engine asset and the versions' assets. The images
/// themselves are written by the app (write_bytes) before this.
#[tauri::command]
pub async fn asset_write(projects: State<'_, Projects>, id: String, dir: String, doc: Value, images: Value) -> Result<(), String> {
    let engine = {
        let mut m = projects.lock();
        let e = m.get_mut(&id).ok_or(format!("project {id} is not open"))?;
        e.dir = Some(dir.clone());
        e.engine.clone()
    };
    blocking(move || folder::write_asset(Path::new(&dir), &doc, &images, &engine)).await
}

#[tauri::command]
pub fn project_close(projects: State<Projects>, id: String) {
    if let Some(e) = projects.lock().remove(&id) {
        e.cancel.store(true, Ordering::Relaxed);
    }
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
