use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;

struct ServerProcess(Mutex<Option<Child>>);

#[tauri::command]
fn get_app_info() -> &'static str {
    "Trailhead Desktop Control Center v0.1.0"
}

#[tauri::command]
fn get_server_status(state: tauri::State<ServerProcess>) -> &'static str {
    if is_trailhead_server_healthy("127.0.0.1:47418") {
        return "running";
    }
    let guard = state.0.lock().ok();
    if guard.and_then(|g| g.as_ref().map(|_| true)).unwrap_or(false) {
        "starting"
    } else {
        "stopped"
    }
}

#[tauri::command]
fn get_installed_mcp_path(app: tauri::AppHandle) -> Option<String> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("resources").join("mcp.mjs");
        if bundled.exists() {
            return Some(bundled.to_string_lossy().to_string());
        }
        let flat = res_dir.join("mcp.mjs");
        if flat.exists() {
            return Some(flat.to_string_lossy().to_string());
        }
    }
    let dev_bundled = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/mcp.mjs");
    if dev_bundled.exists() {
        return Some(dev_bundled.to_string_lossy().to_string());
    }
    None
}

fn is_trailhead_server_healthy(addr: &str) -> bool {
    let Ok(sock) = addr.parse::<SocketAddr>() else {
        return false;
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&sock, Duration::from_millis(200)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(300)));
    let req = format!("GET /api/health HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = String::new();
    let _ = stream.read_to_string(&mut buf);
    buf.contains("\"app\":\"trailhead\"")
}

fn resolve_server_entry(app: &tauri::App) -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("TRAILHEAD_SERVER_JS") {
        let p = PathBuf::from(explicit);
        if p.exists() {
            return Some(p);
        }
    }

    // Packaged Tauri resource (resources/server.mjs)
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("resources").join("server.mjs");
        if bundled.exists() {
            return Some(bundled);
        }
        let flat = res_dir.join("server.mjs");
        if flat.exists() {
            return Some(flat);
        }
    }

    // Dev workspace relative to apps/desktop/src-tauri
    let dev_bundled = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources/server.mjs");
    if dev_bundled.exists() {
        return Some(dev_bundled);
    }

    let dev_dist = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/server/dist/index.js");
    if dev_dist.exists() {
        return Some(dev_dist);
    }

    None
}

fn resolve_db_path(app: &tauri::App) -> PathBuf {
    if let Ok(explicit) = std::env::var("TRAILHEAD_DB") {
        return PathBuf::from(explicit);
    }
    if let Ok(data_dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&data_dir);
        return data_dir.join("trailhead.db");
    }
    PathBuf::from("trailhead.db")
}

fn maybe_spawn_server(app: &tauri::App) -> Option<Child> {
    if is_trailhead_server_healthy("127.0.0.1:47418") {
        return None;
    }
    let entry = resolve_server_entry(app)?;
    let db_path = resolve_db_path(app);
    Command::new("node")
        .arg(entry)
        .env("TRAILHEAD_DB", db_path)
        .spawn()
        .ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(ServerProcess(Mutex::new(None)))
        .setup(|app| {
            if let Some(child) = maybe_spawn_server(app) {
                let state = app.state::<ServerProcess>();
                if let Ok(mut guard) = state.0.lock() {
                    *guard = Some(child);
                };
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_app_info, get_server_status, get_installed_mcp_path])
        .build(tauri::generate_context!())
        .expect("error while building Trailhead desktop application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = app_handle.state::<ServerProcess>();
            if let Ok(mut guard) = state.0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            };
        }
    });
}
