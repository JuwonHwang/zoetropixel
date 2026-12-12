// Window capture: a PNG of what the webview shows right now, so an outside agent can check the layout (MCP "window" tool).
// macOS: WKWebView takeSnapshot, which needs no screen-recording permission. Other systems: not implemented yet.
use tauri::{ipc::Response, WebviewWindow};

#[tauri::command]
pub async fn capture_window(window: WebviewWindow) -> Result<Response, String> {
    #[cfg(target_os = "macos")]
    {
        mac::snapshot(&window).await.map(Response::new)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("window capture is implemented only on macOS".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;
    use std::sync::{mpsc, Mutex};
    use std::time::Duration;

    pub async fn snapshot(window: &tauri::WebviewWindow) -> Result<Vec<u8>, String> {
        let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
        // with_webview runs on the main thread; WebKit calls the completion block on the main thread later
        window
            .with_webview(move |wv| unsafe {
                let view = &*(wv.inner() as *const WKWebView);
                let tx = Mutex::new(Some(tx));
                let done = RcBlock::new(move |img: *mut NSImage, err: *mut NSError| {
                    if let Some(tx) = tx.lock().unwrap().take() {
                        let _ = tx.send(png(img.as_ref(), err.as_ref()));
                    }
                });
                view.takeSnapshotWithConfiguration_completionHandler(None, &done);
            })
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|_| "the snapshot did not finish within 10 seconds".to_string())?
    }

    fn png(img: Option<&NSImage>, err: Option<&NSError>) -> Result<Vec<u8>, String> {
        if let Some(e) = err {
            return Err(e.localizedDescription().to_string());
        }
        let img = img.ok_or("the snapshot returned no image")?;
        let tiff = img.TIFFRepresentation().ok_or("the snapshot has no bitmap data")?;
        let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("the snapshot bitmap could not be read")?;
        let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }
            .ok_or("PNG encoding failed")?;
        Ok(data.to_vec())
    }
}
