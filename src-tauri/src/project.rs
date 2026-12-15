// Engine projects: one `zpx_engine::project::Engine` per open project file (keyed by the project's work id).
// The board and the studio both read and change a project through these commands; every change is announced
// with a "project-changed" event so each side shows the same state. Rendering and checks run off the UI thread.
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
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
    Ok(register(&projects, loaded, Some(dir)))
}
fn register(projects: &Projects, loaded: folder::Loaded, dir: Option<String>) -> Value {
    let mut m = projects.lock();
    let named = loaded.doc.get("workId").and_then(|w| w.as_str()).filter(|w| !w.is_empty()).map(String::from);
    let mut id = named.unwrap_or_else(|| format!("asset-{}", now_ms()));
    if m.get(&id).is_some_and(|e| dir.is_none() || e.dir != dir) {
        let base = id.clone();
        let mut n = 2;
        while m.contains_key(&id) {
            id = format!("{base}-{n}");
            n += 1;
        }
    }
    let summary = loaded.engine.summary();
    m.insert(id.clone(), Entry { engine: loaded.engine, dir, cancel: Default::default() });
    json!({ "id": id, "doc": loaded.doc, "images": loaded.images, "summary": summary })
}

// ---------- Backups of unsaved changes ----------
// <app data>/backups/<bid>/current.json { gen, meta } names the last complete copy, g<gen>/, an asset folder.
// The next copy is written in full to g<gen+1>/ and becomes the backup when current.json is replaced, so a crash
// while writing leaves the previous copy. Images the previous copy holds are linked into the next one, not sent again.
fn backup_dir(app: &AppHandle, bid: &str) -> Result<PathBuf, String> {
    if bid.is_empty() || bid.len() > 64 || !bid.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("not a backup id: {bid}"));
    }
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups").join(bid))
}
fn backup_current(dir: &Path) -> Option<(u64, Value)> {
    let x: Value = serde_json::from_slice(&std::fs::read(dir.join("current.json")).ok()?).ok()?;
    Some((x.get("gen")?.as_u64()?, x.get("meta").cloned().unwrap_or(Value::Null)))
}
/// A path inside a copy: relative, no "..", as the app's image list names files.
fn inside(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if rel.is_empty() || p.is_absolute() || p.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
        return Err(format!("not a file of the asset: {rel}"));
    }
    Ok(dir.join(p))
}
/// Starts the next copy: removes unfinished copies and returns the folder to write the new images to.
#[tauri::command]
pub async fn backup_begin(app: AppHandle, bid: String) -> Result<String, String> {
    let dir = backup_dir(&app, &bid)?;
    blocking(move || {
        let gen = backup_current(&dir).map(|c| c.0).unwrap_or(0);
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for ent in rd.flatten() {
                let n = ent.file_name().to_string_lossy().into_owned();
                if n.starts_with('g') && n != format!("g{gen}") && ent.path().is_dir() {
                    let _ = std::fs::remove_dir_all(ent.path());
                }
            }
        }
        let next = dir.join(format!("g{}", gen + 1));
        std::fs::create_dir_all(&next).map_err(|e| format!("{}: {e}", next.display()))?;
        Ok(next.to_string_lossy().into_owned())
    })
    .await
}
/// Finishes the copy begun with backup_begin: links `link` (files of the previous copy) into it, writes the asset
/// folder (the board's doc and image list, the engine as it is now) and makes it the backup.
#[tauri::command]
pub async fn backup_commit(app: AppHandle, projects: State<'_, Projects>, id: String, bid: String, doc: Value, images: Value, link: Vec<String>, meta: Value) -> Result<(), String> {
    let dir = backup_dir(&app, &bid)?;
    let engine = projects.with(&id, |e| Ok(e.engine.clone()))?;
    blocking(move || {
        let gen = backup_current(&dir).map(|c| c.0).unwrap_or(0);
        let (prev, next) = (dir.join(format!("g{gen}")), dir.join(format!("g{}", gen + 1)));
        if !next.is_dir() {
            return Err("the backup copy was not begun".into());
        }
        for f in &link {
            let (from, to) = (inside(&prev, f)?, inside(&next, f)?);
            if to.exists() {
                continue;
            }
            if let Some(p) = to.parent() {
                std::fs::create_dir_all(p).map_err(|e| format!("{}: {e}", p.display()))?;
            }
            if std::fs::hard_link(&from, &to).is_err() {
                std::fs::copy(&from, &to).map_err(|e| format!("{}: {e}", from.display()))?;
            }
        }
        folder::write_asset(&next, &doc, &images, &engine)?;
        let cur = serde_json::to_vec_pretty(&json!({ "gen": gen + 1, "meta": meta })).map_err(|e| e.to_string())?;
        folder::write_atomic(&dir.join("current.json"), &cur)?;
        let _ = std::fs::remove_dir_all(&prev);
        Ok(())
    })
    .await
}
/// Every backup: { bid, dir (its current copy), meta }.
#[tauri::command]
pub async fn backup_list(app: AppHandle) -> Result<Value, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups");
    blocking(move || {
        let mut out = vec![];
        for ent in std::fs::read_dir(&root).into_iter().flatten().flatten() {
            let dir = ent.path();
            if let Some((gen, meta)) = backup_current(&dir) {
                let copy = dir.join(format!("g{gen}"));
                if copy.join(folder::ASSET_FILE).is_file() {
                    out.push(json!({ "bid": ent.file_name().to_string_lossy(), "dir": copy.to_string_lossy(), "meta": meta }));
                }
            }
        }
        Ok(Value::Array(out))
    })
    .await
}
/// Changes the backup's meta (an asset moved while it had unsaved changes).
#[tauri::command]
pub async fn backup_meta(app: AppHandle, bid: String, meta: Value) -> Result<(), String> {
    let dir = backup_dir(&app, &bid)?;
    blocking(move || {
        let Some((gen, _)) = backup_current(&dir) else { return Ok(()) };
        let cur = serde_json::to_vec_pretty(&json!({ "gen": gen, "meta": meta })).map_err(|e| e.to_string())?;
        folder::write_atomic(&dir.join("current.json"), &cur)
    })
    .await
}
#[tauri::command]
pub async fn backup_drop(app: AppHandle, bid: String) -> Result<(), String> {
    let dir = backup_dir(&app, &bid)?;
    blocking(move || match std::fs::remove_dir_all(&dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("{}: {e}", dir.display())),
        _ => Ok(()),
    })
    .await
}
/// Opens a backup copy as the asset at `dir` (None: an asset not saved yet). Returns what asset_open returns.
#[tauri::command]
pub async fn asset_restore(projects: State<'_, Projects>, from: String, dir: Option<String>) -> Result<Value, String> {
    let loaded = blocking(move || folder::read_asset(Path::new(&from))).await?;
    Ok(register(&projects, loaded, dir))
}
/// What the saved asset folder holds now (its pipeline and engine asset files), to tell whether it changed after a
/// backup was made. Null when the folder has no asset.
#[tauri::command]
pub async fn asset_fingerprint(dir: String) -> Result<Value, String> {
    blocking(move || {
        let p = Path::new(&dir);
        let Ok(a) = std::fs::read(p.join(folder::ASSET_FILE)) else { return Ok(Value::Null) };
        let b = std::fs::read(folder::asset_file(p)).unwrap_or_default();
        // FNV-1a over both files: the same bytes give the same text on every machine and app version
        let mut h: u64 = 0xcbf29ce484222325;
        for x in a.iter().chain(&[0u8]).chain(b.iter()) {
            h ^= *x as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        Ok(json!(format!("{h:016x}")))
    })
    .await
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
/// The blob of a rendered sheet: baked, albedo and normal, and the FX layers when some frame has FX.
fn sheet_blob(v: impl Serialize, sh: &sheet::Sheet) -> Vec<u8> {
    let mut pngs: Vec<(&str, &[u8])> = vec![("baked", &sh.baked), ("albedo", &sh.albedo), ("normal", &sh.normal)];
    if let Some(l) = &sh.layers {
        pngs.extend([("fx", l.fx.as_slice()), ("fx_back", l.fx_back.as_slice())]);
    }
    blob(json!({ "version": v, "meta": sh.meta }), &pngs)
}
fn blob(info: Value, pngs: &[(&str, &[u8])]) -> Vec<u8> {
    let mut info = info;
    let mut off = 0;
    let mut images = serde_json::Map::new();
    for (n, d) in pngs {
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

/// The FX assets an asset's clips place, read from the project the asset folder is in (none for an asset that is
/// not saved in a project).
fn fx_lib(asset_dir: Option<&str>, asset: &zpx_engine::spec::Asset) -> zpx_engine::fx::Lib {
    let root = asset_dir.and_then(|d| folder::project_root(Path::new(d)));
    folder::fx_lib(root.as_deref(), asset).0
}

/// Renders the sheet of the current asset with the current settings and records it as a new version.
/// Returns { version, meta } and the baked, albedo and normal sheets. A render whose asset or settings changed
/// meanwhile, or that was cancelled, makes no version.
#[tauri::command]
pub async fn project_render(app: AppHandle, projects: State<'_, Projects>, id: String, note: String, at: u64) -> Result<tauri::ipc::Response, String> {
    let p = projects.inner().clone();
    let id2 = id.clone();
    let (out, rev) = blocking(move || {
        let (asset, doc, settings, rev, cancel, dir) = p.with(&id2, |e| {
            // lengths and loop settings changed in the settings are applied to the clips first
            e.engine.apply_timing()?;
            let (a, d, s, r) = e.engine.render_input()?;
            Ok((a, d, s, r, e.cancel.clone(), e.dir.clone()))
        })?;
        let job_cancelled = || cancel.load(Ordering::Relaxed);
        let sh = sheet::render_fx(&asset, &fx_lib(dir.as_deref(), &asset), &settings, &job_cancelled)?;
        p.with(&id2, |e| {
            if cancel.load(Ordering::Relaxed) && e.engine.job.as_ref().map(|j| j.cancelled).unwrap_or(false) {
                return Err("cancelled".into());
            }
            let v = e.engine.add_version(rev, &doc, &settings, sh.clips.clone(), &note, at, &id2)?;
            Ok((sheet_blob(v, &sh), e.engine.rev))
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
        let (asset, settings, v, dir) = p.with(&id, |e| e.engine.version_input(n).map(|(a, s, v)| (a, s, v, e.dir.clone())))?;
        let sh = sheet::render_fx(&asset, &fx_lib(dir.as_deref(), &asset), &settings, &|| false)?;
        Ok(tauri::ipc::Response::new(sheet_blob(v, &sh)))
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
