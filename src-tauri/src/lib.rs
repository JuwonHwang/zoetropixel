mod mcp;

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{Emitter, Manager, State};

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
fn write_atomic(path: &str, bytes: &[u8]) -> Result<(), String> {
    let p = Path::new(path);
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    let mut tmp = PathBuf::from(path);
    tmp.set_extension(format!(
        "{}.tmp",
        p.extension().and_then(|x| x.to_str()).unwrap_or("")
    ));
    fs::write(&tmp, bytes).map_err(|e| format!("{}: {e}", tmp.display()))?;
    fs::rename(&tmp, p).map_err(|e| format!("{path}: {e}"))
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

#[tauri::command]
fn trash_file(path: String) -> Result<(), String> {
    trash::delete(&path).map_err(|e| format!("{path}: {e}"))
}

#[derive(Serialize)]
struct Entry {
    path: String,
    modified: u64,
}

// .zpx files directly in the folder (subfolders are not scanned)
#[tauri::command]
fn list_sprites(dir: String) -> Result<Vec<Entry>, String> {
    let rd = match fs::read_dir(&dir) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(format!("{dir}: {e}")),
    };
    let mut out = vec![];
    for ent in rd.flatten() {
        let p = ent.path();
        if p.extension().and_then(|x| x.to_str()) != Some("zpx") {
            continue;
        }
        let modified = ent
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        out.push(Entry { path: p.to_string_lossy().replace('\\', "/"), modified });
    }
    Ok(out)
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
    let mut cmd = Command::new(&program);
    cmd.args(&args).current_dir(&cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // no console window (CREATE_NO_WINDOW)
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(unix)]
    own_group(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("{program}: {e}"))?;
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
                drop(map);
                // brief wait so remaining output lines are sent first
                std::thread::sleep(std::time::Duration::from_millis(200));
                let _ = app2.emit("proc-exit", ProcExit { id, code: status.code() });
                return;
            }
            Ok(None) => {}
            Err(_) => {
                map.remove(&id);
                let _ = app2.emit("proc-exit", ProcExit { id, code: None });
                return;
            }
        }
    });
    Ok(())
}

// Find an executable on PATH. On Windows only .exe is checked, like Command::new
#[tauri::command]
fn program_exists(program: String) -> bool {
    let name = if cfg!(windows) { format!("{program}.exe") } else { program };
    std::env::var_os("PATH").is_some_and(|paths| std::env::split_paths(&paths).any(|dir| dir.join(&name).is_file()))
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Procs::default())
        .manage(mcp::Mcp::default())
        .setup(|app| {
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
            list_sprites,
            trash_file,
            proc_run,
            proc_kill,
            program_exists,
            mcp::mcp_reply,
            mcp::mcp_port
        ])
        .build(tauri::generate_context!())
        .expect("failed to start the sprite studio app")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                kill_all(&app.state::<Procs>());
            }
        });
}
