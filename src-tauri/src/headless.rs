// The headless dev app (scripts/app-headless.mjs, ZPX_HEADLESS=1): an agent drives it over MCP while the user works.
// A hidden window stops the webview's drawing (requestAnimationFrame does not run), and so does a window that other
// windows cover (macOS reports it occluded and WebKit pauses it). So the window is on screen but fully transparent,
// lets every click through, floats above other windows on every Space (also beside full-screen apps) and stays out
// of window cycling. MCP `window` captures the webview itself, which the transparency does not affect.
pub fn on() -> bool {
    std::env::var("ZPX_HEADLESS").is_ok_and(|v| v == "1")
}

pub fn hide(w: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSFloatingWindowLevel, NSWindow, NSWindowCollectionBehavior as B};
        let Ok(ptr) = w.ns_window() else { return };
        // setup runs on the main thread, where AppKit windows must be changed
        unsafe {
            let win = &*(ptr as *const NSWindow);
            win.setAlphaValue(0.0);
            win.setIgnoresMouseEvents(true);
            win.setCollectionBehavior(B::CanJoinAllSpaces | B::Stationary | B::IgnoresCycle | B::FullScreenAuxiliary);
            win.setLevel(NSFloatingWindowLevel);
            win.orderFrontRegardless();
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = w;
}
