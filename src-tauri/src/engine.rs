// Commands of the pixel-art engine (crate zpx_engine). Rendering runs off the UI thread.
use serde_json::Value;
use std::path::PathBuf;

/// Renders a clip (or the rest pose when `clip` is None) and returns every channel as PNG sheets in one blob
/// (layout in zpx_engine::preview).
#[tauri::command]
pub async fn engine_render(asset: String, style: Value, clip: Option<String>) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || zpx_engine::preview::blob(&asset, &style, clip.as_deref()))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn engine_check(asset: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || zpx_engine::preview::check(&asset)).await.map_err(|e| e.to_string())?
}

/// Writes the full sprite set (all channels, meta, GIFs, asset document, reference shader) to `dir`.
#[tauri::command]
pub async fn engine_export(asset: String, style: Value, dir: String, name: String, clips: Option<Vec<String>>, frames: bool, gif_scale: u32) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let a = zpx_engine::load_asset(&asset)?;
        let st = zpx_engine::spec::Style::layered(&a, &style);
        zpx_engine::preview::export_all(&a, &st, &PathBuf::from(dir), &name, clips.as_deref(), frames, gif_scale.max(1) as usize, None)
    })
    .await
    .map_err(|e| e.to_string())?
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
