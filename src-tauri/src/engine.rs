// Commands of the pixel-art engine (crate zpx_engine). Rendering runs off the UI thread.
use serde_json::Value;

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
