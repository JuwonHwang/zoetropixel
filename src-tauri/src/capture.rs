// Window capture: a PNG of what the webview shows right now, so an outside agent can check the layout (MCP "window" tool).
// Both platforms capture the webview directly, including when the window is hidden.
use tauri::{ipc::Response, WebviewWindow};

#[tauri::command]
pub async fn capture_window(window: WebviewWindow) -> Result<Response, String> {
    #[cfg(target_os = "macos")]
    {
        mac::snapshot(&window).await.map(Response::new)
    }
    #[cfg(windows)]
    {
        win::snapshot(&window).await.map(Response::new)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = window;
        Err("window capture requires macOS or Windows".into())
    }
}

#[cfg(windows)]
mod win {
    use std::{sync::mpsc, time::Duration};
    use webview2_com::{
        CapturePreviewCompletedHandler,
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
    };
    use windows::Win32::{
        System::Com::{IStream, STREAM_SEEK_END, STREAM_SEEK_SET},
        UI::Shell::SHCreateMemStream,
    };

    fn read_png(stream: &IStream) -> Result<Vec<u8>, String> {
        let mut size = 0;
        let mut read = 0;
        unsafe {
            stream
                .Seek(0, STREAM_SEEK_END, Some(&mut size))
                .map_err(|e| e.to_string())?;
            let len = u32::try_from(size).map_err(|_| "capture too large")?;
            stream.Seek(0, STREAM_SEEK_SET, None).map_err(|e| e.to_string())?;
            let mut bytes = vec![0u8; len as usize];
            stream
                .Read(bytes.as_mut_ptr().cast(), len, Some(&mut read))
                .ok()
                .map_err(|e| e.to_string())?;
            if read != len || len == 0 {
                return Err("incomplete WebView2 capture".into());
            }
            Ok(bytes)
        }
    }

    pub async fn snapshot(window: &tauri::WebviewWindow) -> Result<Vec<u8>, String> {
        let (tx, rx) = mpsc::channel();
        window
            .with_webview(move |wv| unsafe {
                let Some(stream) = SHCreateMemStream(None) else {
                    let _ = tx.send(Err("cannot allocate capture stream".into()));
                    return;
                };
                let output = stream.clone();
                let done = tx.clone();
                let handler = CapturePreviewCompletedHandler::create(Box::new(move |status| {
                    let _ = done.send(status.map_err(|e| e.to_string()).and_then(|_| read_png(&output)));
                    Ok(())
                }));
                if let Err(e) = wv.controller().CoreWebView2().and_then(|view| {
                    view.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &handler)
                }) {
                    let _ = tx.send(Err(e.to_string()));
                }
            })
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?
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
