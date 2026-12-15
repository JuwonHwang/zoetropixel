// Folder projects: a project is a folder (zpx.project.json at its root) and every asset is a folder inside it
// that holds pipeline.json. Everything is plain files, so a project lives in a game's repository.
//
//   <project>/zpx.project.json           { format, version, name, defaults, export }
//   <project>/<folders…>/<asset>/
//     pipeline.json                      { format, version, doc, images, engine }
//     <asset>.zpa.json                   the engine asset (absent before the model stage)
//     refs/…  versions/v<n>/…            images, written by the app (named in `images`)
//     versions/v<n>/asset.zpa.json       the asset version n was rendered from
//
// `doc` and `images` belong to the app's board (request, settings, thread, versions; image key → { file, meta });
// `engine` is the engine pipeline (project.rs) without its asset and snapshots, which have their own files.
use crate::project::{hash, Engine, SCHEMA};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

pub const PROJECT_FILE: &str = "zpx.project.json";
pub const ASSET_FILE: &str = "pipeline.json";
pub const PROJECT_FORMAT: &str = "zoetropixel-project";
pub const ASSET_FORMAT: &str = "zoetropixel-asset";
/// Bump when the saved shape changes. The app was never released, so older shapes are refused, not converted.
pub const VERSION: u64 = 1;
/// Folders never searched for assets.
const SKIP: [&str; 6] = ["node_modules", "target", "dist", "build", "versions", "refs"];
const MAX_DEPTH: usize = 8;

fn read_json(p: &Path) -> Result<Value, String> {
    let text = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("{}: not valid JSON: {e}", p.display()))
}
/// Written beside the target and swapped in, so a failed write keeps the file.
pub fn write_atomic(p: &Path, bytes: &[u8]) -> Result<(), String> {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    let mut tmp = p.as_os_str().to_owned();
    tmp.push(format!(".{}-{}.tmp", std::process::id(), SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, bytes).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, p).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("{}: {e}", p.display())
    })
}
fn write_json(p: &Path, v: &Value) -> Result<(), String> {
    let mut text = serde_json::to_string_pretty(v).map_err(|e| e.to_string())?;
    text.push('\n');
    write_atomic(p, text.as_bytes())
}
fn check(v: &Value, format: &str, p: &Path) -> Result<(), String> {
    if v.get("format").and_then(|f| f.as_str()) != Some(format) {
        return Err(format!("{}: not a {format} file", p.display()));
    }
    let n = v.get("version").and_then(|n| n.as_u64()).unwrap_or(0);
    if n != VERSION {
        return Err(format!("{}: file format {n} is not the one this app reads ({VERSION})", p.display()));
    }
    Ok(())
}

// ---------- Project ----------
/// A new project file. `name` defaults to the folder's name.
pub fn new_project(name: &str) -> Value {
    json!({ "format": PROJECT_FORMAT, "version": VERSION, "name": name, "defaults": {}, "export": {} })
}
pub fn is_project(dir: &Path) -> bool {
    dir.join(PROJECT_FILE).is_file()
}
pub fn read_project(dir: &Path) -> Result<Value, String> {
    let p = dir.join(PROJECT_FILE);
    let v = read_json(&p)?;
    check(&v, PROJECT_FORMAT, &p)?;
    Ok(v)
}
pub fn write_project(dir: &Path, project: &Value) -> Result<(), String> {
    let mut v = project.clone();
    if !v.is_object() {
        return Err("project: not an object".into());
    }
    v["format"] = json!(PROJECT_FORMAT);
    v["version"] = json!(VERSION);
    write_json(&dir.join(PROJECT_FILE), &v)
}
/// The project folder an asset folder is in: the nearest folder above it with a project file.
pub fn project_root(asset_dir: &Path) -> Option<PathBuf> {
    asset_dir.ancestors().skip(1).find(|d| is_project(d)).map(Path::to_path_buf)
}
/// The FX assets a model places (fx::Lib), read from their asset folders in the project (`use` is the folder's path
/// from the project folder), with the errors of the ones that cannot be read. None of them is read without a root.
pub fn fx_lib(root: Option<&Path>, model: &crate::spec::Asset) -> (crate::fx::Lib, Vec<String>) {
    let Some(root) = root else { return Default::default() };
    crate::fx::load_lib(model, |u| {
        // a use outside the project folder is not read
        if u.split('/').any(|p| p.is_empty() || p == "." || p == "..") {
            return None;
        }
        std::fs::read_to_string(asset_file(&root.join(u))).ok()
    })
}

/// Opens a folder as a project, creating its project file when there is none.
pub fn open_project(dir: &Path) -> Result<Value, String> {
    if !dir.is_dir() {
        return Err(format!("{}: not a folder", dir.display()));
    }
    if is_project(dir) {
        return read_project(dir);
    }
    let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "project".into());
    let v = new_project(&name);
    write_project(dir, &v)?;
    Ok(v)
}

#[derive(Serialize, Clone, Debug)]
pub struct AssetEntry {
    /// Path from the project folder, with "/" (e.g. "characters/swordsman").
    pub rel: String,
    pub name: String,
    /// Last change of pipeline.json, in ms since 1970.
    pub modified: u64,
    /// What the project overview shows without opening the asset.
    pub card: Card,
}
/// The overview card of an asset, read from its pipeline.json.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Card {
    pub brief: String,
    /// Number of the current sheet version, and how many there are.
    pub version: Option<u64>,
    pub versions: usize,
    /// The engine asset exists (the model stage is done).
    pub model: bool,
    pub height: Option<u64>,
    pub dirs: Option<usize>,
    /// Picture for the card: a file of the asset folder and the part of it to show (x, y, w, h; none: the whole image).
    pub thumb: Option<Thumb>,
    /// The engine asset's kind ("fx": an FX asset that model clips place; empty: a model).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    /// Of an FX asset: its clips and their lengths in seconds, for placing it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clips: Option<std::collections::BTreeMap<String, f32>>,
}
#[derive(Debug, Clone, Serialize)]
pub struct Thumb {
    pub file: String,
    pub crop: Option<[u64; 4]>,
}
fn card(dir: &Path) -> Card {
    let Some(x) = std::fs::read_to_string(dir.join(ASSET_FILE)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return Card::default() };
    let doc = &x["doc"];
    let images = &x["images"];
    let work = doc["workId"].as_str().unwrap_or("");
    let versions = doc["versions"].as_array().map(|v| v.len()).unwrap_or(0);
    let version = doc["current"].as_u64().or_else(|| doc["versions"].as_array().and_then(|v| v.last()).and_then(|v| v["n"].as_u64()));
    let file_of = |key: &str| images[key]["file"].as_str().map(str::to_string);
    // the first frame of the current sheet, else the chosen reference image, else the first candidate
    let thumb = version
        .and_then(|n| {
            let key = format!("{work}:v{n}");
            let m = &images[&key]["meta"];
            file_of(&key).map(|file| Thumb { file, crop: m["w"].as_u64().zip(m["h"].as_u64()).map(|(w, h)| [0, 0, w, h]) })
        })
        .or_else(|| {
            let i = doc["concept"].as_u64().or_else(|| doc["cands"].as_array().and_then(|c| c.first()).and_then(Value::as_u64))?;
            let key = doc["candKeys"][i.to_string()].as_str()?;
            file_of(key).map(|file| Thumb { file, crop: None })
        });
    // kind and clip lengths from the engine asset, read past everything else in it
    #[derive(serde::Deserialize)]
    struct Head {
        #[serde(default)]
        kind: String,
        #[serde(default)]
        clips: std::collections::BTreeMap<String, HeadClip>,
    }
    #[derive(serde::Deserialize)]
    struct HeadClip {
        duration: f32,
    }
    let head = std::fs::read_to_string(asset_file(dir)).ok().and_then(|t| serde_json::from_str::<Head>(&t).ok());
    let (kind, clips) = match head {
        Some(h) if h.kind == "fx" => (h.kind, Some(h.clips.into_iter().map(|(k, c)| (k, c.duration)).collect())),
        Some(h) => (h.kind, None),
        None => (String::new(), None),
    };
    Card {
        kind,
        clips,
        brief: doc["brief"].as_str().unwrap_or("").chars().take(200).collect(),
        version,
        versions,
        model: asset_file(dir).is_file(),
        height: doc["height"].as_u64(),
        dirs: doc["angles"].as_array().map(|a| a.len()),
        thumb,
    }
}
/// The assets of a project: every folder that holds pipeline.json (not searched below an asset, hidden folders,
/// or folders of build tools), sorted by path.
pub fn list_assets(root: &Path) -> Vec<AssetEntry> {
    let mut out = Vec::new();
    walk(root, root, 0, &mut out);
    out.sort_by(|a, b| a.rel.to_lowercase().cmp(&b.rel.to_lowercase()));
    out
}
fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<AssetEntry>) {
    let file = dir.join(ASSET_FILE);
    if depth > 0 && file.is_file() {
        let modified = std::fs::metadata(&file).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        let rel = dir.strip_prefix(root).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default();
        let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        out.push(AssetEntry { rel, name, modified, card: card(dir) });
        return;
    }
    if depth >= MAX_DEPTH {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        let p = ent.path();
        let n = ent.file_name().to_string_lossy().into_owned();
        if n.starts_with('.') || SKIP.contains(&n.as_str()) || !ent.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        walk(root, &p, depth + 1, out);
    }
}

// ---------- Folders that keep assets ----------
/// The folders of a project that are not assets (folders such as monster/ or deco/ that keep assets, empty or not),
/// as paths from the project folder, sorted. Hidden folders, build folders and folders inside an asset are left out.
pub fn list_folders(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    walk_folders(root, root, 0, &mut out);
    out.sort_by_key(|r| r.to_lowercase());
    out
}
fn walk_folders(root: &Path, dir: &Path, depth: usize, out: &mut Vec<String>) {
    if depth >= MAX_DEPTH {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        let p = ent.path();
        let n = ent.file_name().to_string_lossy().into_owned();
        if n.starts_with('.') || SKIP.contains(&n.as_str()) || !ent.file_type().map(|t| t.is_dir()).unwrap_or(false) || p.join(ASSET_FILE).is_file() {
            continue;
        }
        out.push(p.strip_prefix(root).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default());
        walk_folders(root, &p, depth + 1, out);
    }
}
/// A path from the project folder ("monster/slime"): names joined by "/", none empty, hidden, "." or "..", and no
/// folder on the way that is an asset (nothing is kept inside an asset).
fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let names: Vec<&str> = rel.split('/').collect();
    if rel.is_empty() || names.iter().any(|n| n.is_empty() || n.starts_with('.') || n.contains('\\') || n.contains(':')) || names.len() > MAX_DEPTH {
        return Err(format!("not a folder path in the project: {rel:?}"));
    }
    let mut p = root.to_path_buf();
    for (i, n) in names.iter().enumerate() {
        p.push(n);
        if i + 1 < names.len() && p.join(ASSET_FILE).is_file() {
            return Err(format!("{} is an asset; folders are not kept inside an asset", names[..=i].join("/")));
        }
    }
    Ok(p)
}
/// Makes a folder for assets (and the folders on its way).
pub fn make_folder(root: &Path, rel: &str) -> Result<(), String> {
    let p = inside(root, rel)?;
    if p.join(ASSET_FILE).is_file() {
        return Err(format!("{rel} is an asset"));
    }
    std::fs::create_dir_all(&p).map_err(|e| format!("{rel}: {e}"))
}
/// Moves or renames an asset or a folder of the project: `from` becomes `to` (both paths from the project folder;
/// the folder `to` goes in must exist). An asset that gets another name keeps its engine asset file named after it.
pub fn move_folder(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let src = inside(root, from)?;
    let dst = inside(root, to)?;
    if !src.is_dir() {
        return Err(format!("{from} is not in the project"));
    }
    if to == from || to.starts_with(&format!("{from}/")) {
        return Err(format!("{from} cannot go into itself"));
    }
    if dst.exists() {
        return Err(format!("{to} already exists"));
    }
    if !dst.parent().map(Path::is_dir).unwrap_or(false) {
        return Err(format!("the folder of {to} does not exist"));
    }
    let asset = src.join(ASSET_FILE).is_file();
    let old_file = asset_file(&src);
    std::fs::rename(&src, &dst).map_err(|e| format!("{from} → {to}: {e}"))?;
    let moved = dst.join(old_file.file_name().unwrap_or_default());
    if asset && moved.is_file() && moved != asset_file(&dst) {
        std::fs::rename(&moved, asset_file(&dst)).map_err(|e| format!("{to}: {e}"))?;
    }
    Ok(())
}

// ---------- Asset ----------
/// File of the engine asset in an asset folder: "<folder name>.zpa.json".
pub fn asset_file(dir: &Path) -> PathBuf {
    let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "asset".into());
    dir.join(format!("{name}.zpa.json"))
}
fn version_dir(dir: &Path, n: u32) -> PathBuf {
    dir.join("versions").join(format!("v{n}"))
}

/// An asset folder as read: the board's doc and images, and the engine pipeline.
pub struct Loaded {
    pub doc: Value,
    pub images: Value,
    pub engine: Engine,
}

pub fn read_asset(dir: &Path) -> Result<Loaded, String> {
    let p = dir.join(ASSET_FILE);
    let x = read_json(&p)?;
    check(&x, ASSET_FORMAT, &p)?;
    let mut ev = x.get("engine").cloned().filter(|e| e.is_object()).unwrap_or_else(|| json!({}));
    let file = asset_file(dir);
    if file.is_file() {
        ev["asset"] = read_json(&file)?;
    }
    let mut e: Engine = serde_json::from_value(ev).map_err(|e| format!("{}: the engine section cannot be read: {e}", p.display()))?;
    if e.schema > SCHEMA {
        return Err(format!("{}: engine section {} is newer than this app reads ({SCHEMA})", p.display(), e.schema));
    }
    e.schema = SCHEMA;
    // the assets the versions were rendered from
    for v in &e.versions {
        let f = version_dir(dir, v.n).join("asset.zpa.json");
        if f.is_file() {
            let a = read_json(&f)?;
            e.snapshots.insert(hash(&a), a.clone());
            // a hand-edited snapshot is still found under the key the version names
            e.snapshots.entry(v.snapshot.clone()).or_insert(a);
        }
    }
    // a job cannot outlive the app that ran it: what it committed stays, the rest reads as cancelled
    e.cancel();
    Ok(Loaded { doc: x.get("doc").cloned().unwrap_or_else(|| json!({})), images: x.get("images").cloned().unwrap_or_else(|| json!({})), engine: e })
}

/// Writes an asset folder. Version folders that no version names any more are removed with their images.
pub fn write_asset(dir: &Path, doc: &Value, images: &Value, e: &Engine) -> Result<(), String> {
    if !doc.is_object() {
        return Err("doc: not an object".into());
    }
    let mut ev = serde_json::to_value(e).map_err(|e| e.to_string())?;
    let o = ev.as_object_mut().unwrap();
    o.remove("asset");
    o.remove("snapshots");
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let file = asset_file(dir);
    match &e.asset {
        Some(a) => {
            // unchanged files are not written again (keeps file times and git quiet)
            if read_json(&file).ok().map(|old| hash(&old)) != Some(hash(a)) {
                write_json(&file, a)?;
            }
        }
        None => {
            let _ = std::fs::remove_file(&file);
        }
    }
    let mut keep = BTreeSet::new();
    for v in &e.versions {
        keep.insert(format!("v{}", v.n));
        let f = version_dir(dir, v.n).join("asset.zpa.json");
        if let Some(a) = e.snapshots.get(&v.snapshot) {
            if !f.is_file() {
                write_json(&f, a)?;
            }
        }
    }
    // versions the board still lists (their sheet images live there too)
    for v in doc.get("versions").and_then(|v| v.as_array()).into_iter().flatten() {
        if let Some(n) = v.get("n").and_then(|n| n.as_u64()) {
            keep.insert(format!("v{n}"));
        }
    }
    if let Ok(rd) = std::fs::read_dir(dir.join("versions")) {
        for ent in rd.flatten() {
            let n = ent.file_name().to_string_lossy().into_owned();
            let numbered = n.len() > 1 && n.starts_with('v') && n[1..].chars().all(|c| c.is_ascii_digit());
            if numbered && !keep.contains(&n) && ent.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                let _ = std::fs::remove_dir_all(ent.path());
            }
        }
    }
    let mut x = Map::new();
    x.insert("format".into(), json!(ASSET_FORMAT));
    x.insert("version".into(), json!(VERSION));
    x.insert("doc".into(), doc.clone());
    x.insert("images".into(), images.clone());
    x.insert("engine".into(), ev);
    write_json(&dir.join(ASSET_FILE), &Value::Object(x))
}
