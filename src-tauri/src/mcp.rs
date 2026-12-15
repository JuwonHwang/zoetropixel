// MCP server (Streamable HTTP, JSON responses only): forwards JSON-RPC bodies received on 127.0.0.1 to the webview (mcp.js) and returns its reply.
// All tool and protocol logic lives in the webview; this side only relays.
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct Mcp {
    port: Mutex<Option<u16>>,
    waiting: Arc<Mutex<HashMap<u64, Sender<String>>>>,
}

#[derive(Clone, Serialize)]
struct McpRequest {
    id: u64,
    body: String,
}

static SEQ: AtomicU64 = AtomicU64::new(1);
// Timeout when the webview doesn't reply: slightly longer than the 5-minute max of the "wait" tool
const REPLY_TIMEOUT: Duration = Duration::from_secs(330);
pub const PORT_FIRST: u16 = 7319;

pub fn start(app: AppHandle, mcp: &Mcp) {
    let mut bound = None;
    // ZPX_MCP_PORT: that port only (the headless dev app, so an agent knows where it is)
    let ports = match std::env::var("ZPX_MCP_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
        Some(p) => p..p + 1,
        None => PORT_FIRST..PORT_FIRST + 10,
    };
    for port in ports {
        if let Ok(l) = TcpListener::bind(("127.0.0.1", port)) {
            bound = Some((l, port));
            break;
        }
    }
    let Some((listener, port)) = bound else { return };
    *mcp.port.lock().unwrap() = Some(port);
    let waiting = mcp.waiting.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            let waiting = waiting.clone();
            std::thread::spawn(move || {
                let _ = handle(stream, &app, &waiting);
            });
        }
    });
}

fn respond(s: &mut TcpStream, status: &str, ctype: Option<&str>, body: &str) -> std::io::Result<()> {
    let mut head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
    if let Some(t) = ctype {
        head.push_str(&format!("Content-Type: {t}\r\n"));
    }
    head.push_str("\r\n");
    s.write_all(head.as_bytes())?;
    s.write_all(body.as_bytes())?;
    s.flush()
}

fn handle(mut stream: TcpStream, app: &AppHandle, waiting: &Arc<Mutex<HashMap<u64, Sender<String>>>>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut r = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    r.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let mut len = 0usize;
    let mut origin = None;
    loop {
        let mut h = String::new();
        if r.read_line(&mut h)? == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            let k = k.trim().to_ascii_lowercase();
            let v = v.trim().to_string();
            if k == "content-length" {
                len = v.parse().unwrap_or(0);
            } else if k == "origin" {
                origin = Some(v);
            }
        }
    }
    // Block browser pages posting here (DNS rebinding): if Origin is present, allow only local addresses
    if let Some(o) = &origin {
        let ok = ["http://127.0.0.1", "http://localhost", "https://127.0.0.1", "https://localhost"].iter().any(|p| o.starts_with(p));
        if !ok {
            return respond(&mut stream, "403 Forbidden", None, "");
        }
    }
    if path.split('?').next() != Some("/mcp") {
        return respond(&mut stream, "404 Not Found", None, "");
    }
    if method != "POST" {
        // no server-initiated stream (SSE)
        return respond(&mut stream, "405 Method Not Allowed", None, "");
    }
    let mut body = vec![0u8; len.min(16 * 1024 * 1024)];
    r.read_exact(&mut body)?;
    let body = String::from_utf8_lossy(&body).to_string();
    let id = SEQ.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = channel();
    waiting.lock().unwrap().insert(id, tx);
    if app.emit("mcp-request", McpRequest { id, body }).is_err() {
        waiting.lock().unwrap().remove(&id);
        return respond(&mut stream, "503 Service Unavailable", None, "");
    }
    let reply = rx.recv_timeout(REPLY_TIMEOUT);
    waiting.lock().unwrap().remove(&id);
    match reply {
        Ok(s) if s.is_empty() => respond(&mut stream, "202 Accepted", None, ""),
        Ok(s) => respond(&mut stream, "200 OK", Some("application/json"), &s),
        Err(_) => respond(&mut stream, "504 Gateway Timeout", None, ""),
    }
}

#[tauri::command]
pub fn mcp_reply(mcp: State<'_, Mcp>, id: u64, body: String) {
    if let Some(tx) = mcp.waiting.lock().unwrap().remove(&id) {
        let _ = tx.send(body);
    }
}

#[tauri::command]
pub fn mcp_port(mcp: State<'_, Mcp>) -> Option<u16> {
    *mcp.port.lock().unwrap()
}
