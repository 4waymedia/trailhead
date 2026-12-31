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
    if is_port_open("127.0.0.1:4318") {
        return "running";
    }
    let guard = state.0.lock().ok();
    if guard.and_then(|g| g.as_ref().map(|_| true)).unwrap_or(false) {
        "starting"
    } else {
        "stopped"
    }
}

fn is_port_open(addr: &str) -> bool {
    let Ok(sock) = addr.parse::<SocketAddr>() else {
        return false;
    };
    TcpStream::connect_timeout(&sock, Duration::from_millis(150)).is_ok()
}

fn resolve_server_entry() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("TRAILHEAD_SERVER_JS") {
        let p = PathBuf::from(explicit);
        if p.exists() {
            return Some(p);
        }
    }

    // Dev workspace relative to apps/desktop/src-tauri
    let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/server/dist/index.js");
    if dev_path.exists() {
        return Some(dev_path);
    }

    // Packaged app fallback next to executable
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join("server/index.js");
            if bundled.exists() {
                return Some(bundled);
            }
        }
    }

    None
}

fn maybe_spawn_server() -> Option<Child> {
    if is_port_open("127.0.0.1:4318") {
        return None;
    }
    let entry = resolve_server_entry()?;
    Command::new("node")
        .arg(entry)
        .spawn()
        .ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(ServerProcess(Mutex::new(None)))
        .setup(|app| {
            if let Some(child) = maybe_spawn_server() {
                let state = app.state::<ServerProcess>();
                if let Ok(mut guard) = state.0.lock() {
                    *guard = Some(child);
                };
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_app_info, get_server_status])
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
