// Commands of the pixel-art engine (crate zpx_engine). Rendering runs off the UI thread.
use serde_json::Value;

/// Renders a clip (or the rest pose when `clip` is None) and returns every channel as PNG sheets in one blob
/// (layout in zpx_engine::preview).
#[tauri::command]
/// `project`: the project folder, where the FX assets the clip places are read from.
pub async fn engine_render(asset: String, style: Value, clip: Option<String>, project: Option<String>) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || zpx_engine::preview::blob_fx(&asset, &style, clip.as_deref(), |a| zpx_engine::folder::fx_lib(project.as_deref().map(std::path::Path::new), a)))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn engine_check(asset: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || zpx_engine::preview::check(&asset)).await.map_err(|e| e.to_string())?
}

/// Asset documents (*.zpa.json) in a folder: [path, modified seconds].
#[tauri::command]
pub fn engine_list(dir: String) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.file_name().and_then(|n| n.to_str()).map(|n| n.ends_with(".zpa.json")).unwrap_or(false) {
                let m = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                out.push((p.to_string_lossy().to_string(), m));
            }
        }
    }
    out.sort();
    out
}

/// Writes the game files of one version sheet (zpx_engine::game_export). The body is one blob: a u32
/// little-endian JSON length, the JSON (an export request plus `images`: {baked, albedo?, normal?} as [offset,
/// length] after the JSON), then the PNG files of the sheet. Returns the paths written.
#[tauri::command]
pub async fn export_game(request: tauri::ipc::Request<'_>) -> Result<Vec<String>, String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else { return Err("export_game takes the sheet as raw bytes".into()) };
    let body = body.clone();
    tauri::async_runtime::spawn_blocking(move || {
        use zpx_engine::game_export::{decode_png, export_fx, Request};
        let n = u32::from_le_bytes(body.get(..4).ok_or("empty request")?.try_into().unwrap()) as usize;
        let head: Value = serde_json::from_slice(body.get(4..4 + n).ok_or("request cut short")?).map_err(|e| e.to_string())?;
        let rest = &body[4 + n..];
        let image = |k: &str| -> Result<Option<Vec<u8>>, String> {
            let Some(r) = head["images"].get(k).and_then(Value::as_array) else { return Ok(None) };
            let (off, len) = (r[0].as_u64().unwrap_or(0) as usize, r[1].as_u64().unwrap_or(0) as usize);
            let png = rest.get(off..off + len).ok_or(format!("{k} image cut short"))?;
            Ok(Some(decode_png(png)?.2))
        };
        let req: Request = serde_json::from_value(head.clone()).map_err(|e| e.to_string())?;
        let baked = image("baked")?.ok_or("no sheet image")?;
        let fx = image("fx")?.zip(image("fx_back")?);
        let files = export_fx(&req, baked, image("albedo")?, image("normal")?, fx)?;
        for (path, bytes) in &files {
            crate::write_atomic(path, bytes)?;
        }
        Ok(files.into_iter().map(|(p, _)| p).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The palette preview figure (zpx_engine::preview::palette_sample) drawn from the mech example, as a PNG.
#[tauri::command]
pub async fn palette_sample(colors: Vec<String>, seed: Option<u64>) -> Result<tauri::ipc::Response, String> {
    const FIGURE: &str = include_str!("../../assets/mech.zpa.json");
    tauri::async_runtime::spawn_blocking(move || zpx_engine::preview::palette_sample(FIGURE, &colors, seed))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}
