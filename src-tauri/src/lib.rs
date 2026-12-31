mod capture;
mod headless;
mod engine;
mod mcp;
mod project;

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

// Files go wherever the user chooses (work folder · game folder), so use commands instead of fs plugin scopes

// Binary files (images etc.): pass as ArrayBuffer instead of a JSON number array
#[tauri::command]
fn read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    fs::read(&path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
}

// Write alongside then swap, so the original survives a failed write
pub(crate) fn write_atomic(path: &str, bytes: &[u8]) -> Result<(), String> {
    let p = Path::new(path);
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    let mut tmp = PathBuf::from(path);
    // one temporary file per write: two saves of the same path must not share it
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    tmp.set_extension(format!(
        "{}.{}-{}.tmp",
        p.extension().and_then(|x| x.to_str()).unwrap_or(""),
        std::process::id(),
        SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    fs::write(&tmp, bytes).map_err(|e| format!("{}: {e}", tmp.display()))?;
    fs::rename(&tmp, p).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{path}: {e}")
    })
}

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> {
    write_atomic(&path, text.as_bytes())
}

#[tauri::command]
fn write_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    write_atomic(&path, &bytes)
}

#[tauri::command]
fn exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
fn ensure_dir(path: String) -> Result<(), String> {
    fs::create_dir_all(&path).map_err(|e| format!("{path}: {e}"))
}

// macOS: NSFileManager instead of the crate's default (an AppleScript to Finder), which needs Automation permission
// and fails without it. The file still goes to the Trash; Finder may not offer "Put Back" for it
#[tauri::command]
fn trash_file(path: String) -> Result<(), String> {
    #[allow(unused_mut)]
    let mut ctx = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        ctx.set_delete_method(DeleteMethod::NsFileManager);
    }
    ctx.delete(&path).map_err(|e| format!("{path}: {e}"))
}

// ---------- Files the OS asks us to open ----------
// A project folder given on the command line, dropped on the Dock icon, or passed by a second launch.
// They wait here until the page takes them, so none are lost while the page is still loading
#[derive(Default)]
struct Opens(Mutex<Vec<String>>);

fn queue_opens(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    let paths: Vec<String> = paths
        .into_iter()
        .filter(|p| p.is_dir())
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .collect();
    if paths.is_empty() {
        return;
    }
    log::info!("asked to open {paths:?}");
    app.state::<Opens>().0.lock().unwrap().extend(paths);
    let _ = app.emit("open-files", ());
}

// Command line arguments as paths, relative ones taken from the launching process's folder
fn arg_paths(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    args.iter().filter(|a| !a.starts_with('-')).map(|a| cwd.join(a)).collect()
}

#[tauri::command]
fn take_opens(opens: State<Opens>) -> Vec<String> {
    std::mem::take(&mut *opens.0.lock().unwrap())
}

use headless::on as headless;

fn focus_main(app: &AppHandle) {
    if headless() {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// ---------- Logs ----------
// Windows: %LOCALAPPDATA%\<identifier>\logs · macOS: ~/Library/Logs/<identifier>
#[tauri::command]
fn open_log_dir(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    #[cfg(windows)]
    let opener = "explorer";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let opener = "xdg-open";
    Command::new(opener).arg(&dir).spawn().map(|_| ()).map_err(|e| format!("{opener}: {e}"))
}

// ---------- Work folder cleanup ----------
// Newest modification time of a folder and its direct entries (the app rewrites AGENT.md on every agent run)
fn last_touched(dir: &Path) -> Option<std::time::SystemTime> {
    let mut newest = fs::metadata(dir).and_then(|m| m.modified()).ok()?;
    for ent in fs::read_dir(dir).ok()?.flatten() {
        if let Ok(t) = ent.metadata().and_then(|m| m.modified()) {
            newest = newest.max(t);
        }
    }
    Some(newest)
}

// Delete <app data>/work/<id> folders that no known project file uses and that went untouched for max_age_days.
// The path is built here, not taken from the page, so only work folders can ever be deleted
#[tauri::command]
fn prune_work(app: tauri::AppHandle, keep: Vec<String>, max_age_days: u64) -> Result<u32, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?.join("work");
    let cutoff = std::time::SystemTime::now() - std::time::Duration::from_secs(max_age_days * 86_400);
    prune_dir(&root, &keep, cutoff)
}

fn prune_dir(root: &Path, keep: &[String], cutoff: std::time::SystemTime) -> Result<u32, String> {
    let rd = match fs::read_dir(root) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(format!("{}: {e}", root.display())),
    };
    let mut removed = 0;
    for ent in rd.flatten() {
        let p = ent.path();
        let name = ent.file_name().to_string_lossy().into_owned();
        if !p.is_dir() || keep.contains(&name) {
            continue;
        }
        if last_touched(&p).is_some_and(|t| t < cutoff) && fs::remove_dir_all(&p).is_ok() {
            log::info!("removed unused work folder {name}");
            removed += 1;
        }
    }
    Ok(removed)
}

// ---------- Agent and image engine processes (Claude Code CLI · Codex CLI) ----------
// Output is emitted line by line as "proc-line" events, then "proc-exit" when done
#[derive(Default)]
struct Procs(Mutex<HashMap<String, Child>>);

#[derive(Clone, Serialize)]
struct ProcLine {
    id: String,
    err: bool,
    line: String,
}

#[derive(Clone, Serialize)]
struct ProcExit {
    id: String,
    code: Option<i32>,
}

#[tauri::command]
fn proc_run(app: tauri::AppHandle, procs: State<Procs>, id: String, program: String, args: Vec<String>, cwd: String) -> Result<(), String> {
    let (exe, lead) = resolve_program(&program).unwrap_or_else(|| (PathBuf::from(&program), Vec::new()));
    let mut cmd = Command::new(&exe);
    cmd.args(&lead).args(&args).current_dir(&cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // no console window (CREATE_NO_WINDOW)
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(unix)]
    own_group(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| {
        log::error!("{id}: could not start {program}: {e}");
        format!("{program}: {e}")
    })?;
    log::info!("{id}: started {program} (pid {}) in {cwd}", child.id());
    for (pipe, err) in [(child.stdout.take().map(|x| Box::new(x) as Box<dyn std::io::Read + Send>), false), (child.stderr.take().map(|x| Box::new(x) as Box<dyn std::io::Read + Send>), true)] {
        let Some(pipe) = pipe else { continue };
        let (app, id) = (app.clone(), id.clone());
        std::thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                let _ = app.emit("proc-line", ProcLine { id: id.clone(), err, line });
            }
        });
    }
    procs.0.lock().unwrap().insert(id.clone(), child);
    let app2 = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(150));
        let procs = app2.state::<Procs>();
        let mut map = procs.0.lock().unwrap();
        let Some(ch) = map.get_mut(&id) else { return };
        match ch.try_wait() {
            Ok(Some(status)) => {
                map.remove(&id);
                match status.code() {
                    Some(0) => log::info!("{id}: exited"),
                    code => log::warn!("{id}: exited with {code:?}"),
                }
                drop(map);
                // brief wait so remaining output lines are sent first
                std::thread::sleep(std::time::Duration::from_millis(200));
                let _ = app2.emit("proc-exit", ProcExit { id, code: status.code() });
                return;
            }
            Ok(None) => {}
            Err(e) => {
                log::error!("{id}: lost track of the process: {e}");
                map.remove(&id);
                let _ = app2.emit("proc-exit", ProcExit { id, code: None });
                return;
            }
        }
    });
    Ok(())
}

fn path_dirs() -> Vec<PathBuf> {
    std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default()
}

// How to start a program named on PATH: the executable, and arguments that go before the caller's.
// Windows: Command::new finds only <name>.exe, but npm and pnpm install CLIs (codex, claude) as <name>.cmd shims.
// A .cmd can't be handed a prompt safely (cmd.exe rewrites quotes, % and line breaks), so run the shim's
// JavaScript entry with node instead, as the shim itself would.
fn resolve_program(program: &str) -> Option<(PathBuf, Vec<String>)> {
    if cfg!(windows) {
        for dir in path_dirs() {
            let exe = dir.join(format!("{program}.exe"));
            if exe.is_file() {
                return Some((exe, Vec::new()));
            }
            for ext in ["cmd", "bat"] {
                let shim = dir.join(format!("{program}.{ext}"));
                if shim.is_file() {
                    if let Some(r) = shim_target(&shim) {
                        return Some(r);
                    }
                }
            }
        }
        None
    } else {
        path_dirs().into_iter().map(|d| d.join(program)).find(|p| p.is_file()).map(|p| (p, Vec::new()))
    }
}

// The node script an npm (cmd-shim) or pnpm shim runs: the quoted "%dp0%\…\x.js" or "%~dp0\…\x.js" in it,
// run with the node.exe beside the shim if there is one, else node from PATH
fn shim_target(shim: &Path) -> Option<(PathBuf, Vec<String>)> {
    let dir = shim.parent()?;
    let text = fs::read_to_string(shim).ok()?;
    let script = text.split('"').skip(1).step_by(2).find_map(|q| {
        let rel = q.strip_prefix("%dp0%").or_else(|| q.strip_prefix("%~dp0"))?;
        let rel = rel.trim_start_matches(['\\', '/']);
        let lower = rel.to_ascii_lowercase();
        let js = [".js", ".cjs", ".mjs"].iter().any(|e| lower.ends_with(e));
        let path = dir.join(rel);
        (js && path.is_file()).then_some(path)
    })?;
    let local = dir.join("node.exe");
    let node = if local.is_file() { local } else { path_dirs().into_iter().map(|d| d.join("node.exe")).find(|p| p.is_file())? };
    Some((node, vec![script.to_string_lossy().into_owned()]))
}

// Whether proc_run can start the program (on Windows also through an npm shim)
#[tauri::command]
fn program_exists(program: String) -> bool {
    resolve_program(&program).is_some()
}

#[tauri::command]
fn proc_kill(procs: State<Procs>, id: String) {
    if let Some(c) = procs.0.lock().unwrap().get_mut(&id) {
        kill_tree(c);
    }
}

// On app exit, kill any still-running agent and image engine processes
fn kill_all(procs: &Procs) {
    for c in procs.0.lock().unwrap().values_mut() {
        kill_tree(c);
    }
}

// Also kills child processes the agent spawned (node etc.)
fn kill_tree(c: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &c.id().to_string()]).creation_flags(0x0800_0000).status();
    }
    #[cfg(unix)]
    kill_group(c.id());
    let _ = c.kill();
}

// Spawn as a new process group leader so children can be found by group id (= pid) when killing
#[cfg(unix)]
fn own_group(cmd: &mut Command) {
    use std::os::unix::process::CommandExt;
    cmd.process_group(0);
}

// Kill the whole group immediately, like taskkill /T /F on Windows (negative pid = process group)
#[cfg(unix)]
fn kill_group(pid: u32) {
    let _ = Command::new("kill").args(["-KILL", "--", &format!("-{pid}")]).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

#[cfg(test)]
mod prune_tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    #[test]
    fn prunes_only_unknown_old_folders() {
        let root = std::env::temp_dir().join(format!("zpx-prune-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for id in ["kept", "unknown"] {
            fs::create_dir_all(root.join(id).join("cands")).unwrap();
            fs::write(root.join(id).join("AGENT.md"), "x").unwrap();
        }
        fs::write(root.join("stray.txt"), "x").unwrap();
        let keep = vec!["kept".to_string()];
        // Cutoff in the past: everything is newer, nothing is removed
        assert_eq!(prune_dir(&root, &keep, SystemTime::now() - Duration::from_secs(3600)).unwrap(), 0);
        // Cutoff in the future: everything counts as old, only the unknown folder goes
        assert_eq!(prune_dir(&root, &keep, SystemTime::now() + Duration::from_secs(3600)).unwrap(), 1);
        assert!(root.join("kept").exists() && !root.join("unknown").exists() && root.join("stray.txt").exists());
        // Missing root is not an error
        assert_eq!(prune_dir(&root.join("nope"), &keep, SystemTime::now()).unwrap(), 0);
        fs::remove_dir_all(&root).unwrap();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn alive(pid: &str) -> bool {
        Command::new("kill").args(["-0", pid]).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
    }

    // shell that spawns one child process and prints its pid
    fn spawn_with_grandchild() -> (Child, String) {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 30 & echo $!; wait"]).stdout(Stdio::piped());
        own_group(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let grandchild = line.trim().to_string();
        assert!(alive(&grandchild));
        (child, grandchild)
    }

    fn assert_gone(pid: &str) {
        for _ in 0..50 {
            if !alive(pid) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        panic!("child process {pid} is still alive");
    }

    #[test]
    fn kill_tree_ends_grandchildren() {
        let (mut child, grandchild) = spawn_with_grandchild();
        kill_tree(&mut child);
        child.wait().unwrap();
        assert_gone(&grandchild);
    }

    #[test]
    fn kill_all_ends_every_process() {
        let procs = Procs::default();
        let mut grandchildren = vec![];
        for id in ["agent", "engine"] {
            let (child, grandchild) = spawn_with_grandchild();
            procs.0.lock().unwrap().insert(id.into(), child);
            grandchildren.push(grandchild);
        }
        kill_all(&procs);
        for c in procs.0.lock().unwrap().values_mut() {
            c.wait().unwrap();
        }
        for g in &grandchildren {
            assert_gone(g);
        }
    }
}

// macOS: apps opened from Finder · Dock get a bare PATH (/usr/bin:/bin:…), so agent CLIs installed with Homebrew · npm · the
// Claude installer (~/.local/bin) are not found. Take PATH from the user's login shell, as a terminal would see it.
// Bounded wait: a shell profile that hangs must not block startup
#[cfg(target_os = "macos")]
fn adopt_shell_path() {
    const MARK: &str = "__ZPX_PATH__";
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let child = Command::new(&shell)
        .args(["-ilc", &format!("printf '{MARK}%s{MARK}' \"$PATH\"")])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(child) = child else { return };
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    let Ok(Ok(out)) = rx.recv_timeout(std::time::Duration::from_secs(5)) else { return };
    let text = String::from_utf8_lossy(&out.stdout);
    // Profiles may print their own text: take what is between the marks
    if let Some(path) = text.split(MARK).nth(1).filter(|p| !p.is_empty()) {
        std::env::set_var("PATH", path);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    adopt_shell_path();
    tauri::Builder::default()
        // First: a second launch hands its files to this window and quits (the dev build has its own identifier, so it runs beside the installed app)
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            queue_opens(app, arg_paths(args.get(1..).unwrap_or_default(), Path::new(&cwd)));
            focus_main(app);
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .clear_targets()
                .target(tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout))
                .target(tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir { file_name: None }))
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .build(),
        )
        // Window size · position · maximized are restored on launch and saved on exit (not headless: that would show it)
        .plugin(if headless() { tauri_plugin_window_state::Builder::new().with_denylist(&["main"]).skip_initial_state("main").build() } else { tauri_plugin_window_state::Builder::new().build() })
        .plugin(tauri_plugin_dialog::init())
        .manage(Procs::default())
        .manage(Opens::default())
        .manage(mcp::Mcp::default())
        .manage(project::Projects::default())
        // A (re)loading page drops its MCP listener: fail requests waiting on it and hold new ones until mcp_ready
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                webview.state::<mcp::Mcp>().page_reset();
            }
        })
        .setup(|app| {
            log::info!("{} {} starting", app.package_info().name, app.package_info().version);
            // headless: no Dock icon and no menu bar of its own, so the app never comes to the front
            if headless() {
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                if let Some(w) = app.get_webview_window("main") {
                    headless::hide(&w);
                }
            }
            let args: Vec<String> = std::env::args().skip(1).collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            queue_opens(app.handle(), arg_paths(&args, &cwd));
            mcp::start(app.handle().clone(), &app.state::<mcp::Mcp>());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_text,
            read_bytes,
            write_text,
            write_bytes,
            exists,
            ensure_dir,
            trash_file,
            proc_run,
            proc_kill,
            program_exists,
            prune_work,
            take_opens,
            open_log_dir,
            mcp::mcp_reply,
            mcp::mcp_ready,
            mcp::mcp_port,
            capture::capture_window,
            engine::engine_render,
            engine::export_game,
            engine::palette_sample,
            engine::engine_check,
            engine::engine_list,
            project::project_open,
            project::project_close,
            project::project_folder_open,
            project::project_folder_list,
            project::project_folder_make,
            project::project_folder_move,
            project::project_folder_save,
            project::asset_open,
            project::asset_write,
            project::asset_restore,
            project::asset_fingerprint,
            project::backup_begin,
            project::backup_commit,
            project::backup_list,
            project::backup_meta,
            project::backup_drop,
            project::project_get,
            project::project_asset,
            project::project_configure,
            project::project_start,
            project::project_begin,
            project::project_submit,
            project::project_fail,
            project::project_cancel,
            project::project_edit,
            project::project_render,
            project::project_sheet,
            project::project_still,
            project::project_restore,
            project::project_drop_version,
            project::project_tool
        ])
        .build(tauri::generate_context!())
        .expect("failed to start the sprite studio app")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                log::info!("exiting");
                kill_all(&app.state::<Procs>());
            }
            // macOS: double-click · Open With · drop on the Dock icon arrive here, not on the command line
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Opened { urls } => {
                queue_opens(app, urls.iter().filter_map(|u| u.to_file_path().ok()));
                focus_main(app);
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::shim_target;
    use std::fs;

    // The .cmd npm writes for a global install (cmd-shim), and the one pnpm writes
    #[test]
    fn npm_and_pnpm_shims() {
        let dir = std::env::temp_dir().join(format!("zpx-shim-{}", std::process::id()));
        let pkg = dir.join("node_modules").join("@openai").join("codex").join("bin");
        fs::create_dir_all(&pkg).unwrap();
        fs::write(pkg.join("codex.js"), "").unwrap();
        fs::write(dir.join("node.exe"), "").unwrap();
        let npm = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n) ELSE (\r\n  SET \"_prog=node\"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n";
        fs::write(dir.join("codex.cmd"), npm).unwrap();
        let (node, lead) = shim_target(&dir.join("codex.cmd")).unwrap();
        assert_eq!(node, dir.join("node.exe"));
        assert_eq!(lead, vec![dir.join("node_modules\\@openai\\codex\\bin\\codex.js").to_string_lossy().into_owned()]);
        let pnpm = "@SETLOCAL\r\n@IF EXIST \"%~dp0\\node.exe\" (\r\n  \"%~dp0\\node.exe\"  \"%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n) ELSE (\r\n  node  \"%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n)\r\n";
        fs::write(dir.join("codex2.cmd"), pnpm).unwrap();
        assert!(shim_target(&dir.join("codex2.cmd")).is_some());
        // A .cmd that runs no node script is not ours to start
        fs::write(dir.join("other.cmd"), "@echo off\r\n\"%~dp0\\tool.exe\" %*\r\n").unwrap();
        assert!(shim_target(&dir.join("other.cmd")).is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}
