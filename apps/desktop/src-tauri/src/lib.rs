use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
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
        let bundled = strip_verbatim(res_dir.join("resources").join("mcp.mjs"));
        if bundled.exists() {
            return Some(bundled.to_string_lossy().to_string());
        }
        let flat = strip_verbatim(res_dir.join("mcp.mjs"));
        if flat.exists() {
            return Some(flat.to_string_lossy().to_string());
        }
    }
    let dev_bundled = strip_verbatim(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/mcp.mjs"));
    if dev_bundled.exists() {
        return Some(dev_bundled.to_string_lossy().to_string());
    }
    None
}

#[tauri::command]
fn get_database_location(app: tauri::AppHandle) -> String {
    resolve_db_path(&app).to_string_lossy().to_string()
}

#[tauri::command]
fn set_database_location(
    app: tauri::AppHandle,
    state: tauri::State<ServerProcess>,
    db_dir: String,
) -> Result<String, String> {
    let dir = strip_verbatim(PathBuf::from(db_dir.trim()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create directory: {e}"))?;
    let db_path = dir.join("trailhead.db");

    let cfg_path = config_file_path(&app);
    if let Some(parent) = cfg_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let cfg_json = serde_json::json!({ "db_path": db_path.to_string_lossy().to_string() });
    std::fs::write(&cfg_path, serde_json::to_string_pretty(&cfg_json).unwrap())
        .map_err(|e| format!("Failed to save config: {e}"))?;

    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut old) = guard.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        if let Some(new_child) = spawn_server_with_db(&app, &db_path) {
            *guard = Some(new_child);
        }
    };

    Ok(db_path.to_string_lossy().to_string())
}

fn strip_verbatim(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(stripped) = s.strip_prefix("\\\\?\\") {
        PathBuf::from(stripped)
    } else {
        path
    }
}

fn resolve_node_binary() -> PathBuf {
    let default_win = PathBuf::from(r"C:\Program Files\nodejs\node.exe");
    if default_win.exists() {
        return default_win;
    }
    PathBuf::from("node")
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

fn resolve_server_entry(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("TRAILHEAD_SERVER_JS") {
        let p = strip_verbatim(PathBuf::from(explicit));
        if p.exists() {
            return Some(p);
        }
    }

    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = strip_verbatim(res_dir.join("resources").join("server.mjs"));
        if bundled.exists() {
            return Some(bundled);
        }
        let flat = strip_verbatim(res_dir.join("server.mjs"));
        if flat.exists() {
            return Some(flat);
        }
    }

    let dev_bundled = strip_verbatim(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/server.mjs"));
    if dev_bundled.exists() {
        return Some(dev_bundled);
    }

    let dev_dist = strip_verbatim(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../packages/server/dist/index.js"),
    );
    if dev_dist.exists() {
        return Some(dev_dist);
    }

    None
}

fn config_file_path(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(data_dir) = app.path().app_data_dir() {
        return strip_verbatim(data_dir).join("trailhead-config.json");
    }
    PathBuf::from("trailhead-config.json")
}

fn resolve_db_path(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(explicit) = std::env::var("TRAILHEAD_DB") {
        return strip_verbatim(PathBuf::from(explicit));
    }
    let cfg_path = config_file_path(app);
    if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(p) = val.get("db_path").and_then(|v| v.as_str()) {
                return strip_verbatim(PathBuf::from(p));
            }
        }
    }
    // Default to Documents/Trailhead/trailhead.db (visible, persistent user folder), falling back to app_data_dir
    let default_db = if let Ok(doc_dir) = app.path().document_dir() {
        let dir = strip_verbatim(doc_dir).join("Trailhead");
        let _ = std::fs::create_dir_all(&dir);
        dir.join("trailhead.db")
    } else if let Ok(data_dir) = app.path().app_data_dir() {
        let clean = strip_verbatim(data_dir);
        let _ = std::fs::create_dir_all(&clean);
        clean.join("trailhead.db")
    } else {
        PathBuf::from("trailhead.db")
    };

    if let Some(parent) = cfg_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let cfg_json = serde_json::json!({ "db_path": default_db.to_string_lossy().to_string() });
    let _ = std::fs::write(&cfg_path, serde_json::to_string_pretty(&cfg_json).unwrap());

    default_db
}

fn spawn_server_with_db(app: &tauri::AppHandle, db_path: &PathBuf) -> Option<Child> {
    let clean_db = strip_verbatim(db_path.clone());
    if let Some(parent) = clean_db.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let entry = resolve_server_entry(app)?;
    let node_bin = resolve_node_binary();

    let mut cmd = Command::new(node_bin);
    cmd.arg(entry).env("TRAILHEAD_DB", &clean_db);

    if let Ok(data_dir) = app.path().app_data_dir() {
        let clean_dir = strip_verbatim(data_dir);
        let _ = std::fs::create_dir_all(&clean_dir);
        if let Ok(log_file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(clean_dir.join("server.log"))
        {
            if let Ok(err_file) = log_file.try_clone() {
                cmd.stdout(Stdio::from(log_file)).stderr(Stdio::from(err_file));
            }
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    cmd.spawn().ok()
}

fn maybe_spawn_server(app: &tauri::AppHandle) -> Option<Child> {
    if is_trailhead_server_healthy("127.0.0.1:47418") {
        return None;
    }
    let db_path = resolve_db_path(app);
    spawn_server_with_db(app, &db_path)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(ServerProcess(Mutex::new(None)))
        .setup(|app| {
            let handle = app.handle();
            if let Some(child) = maybe_spawn_server(handle) {
                let state = app.state::<ServerProcess>();
                if let Ok(mut guard) = state.0.lock() {
                    *guard = Some(child);
                };
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_server_status,
            get_installed_mcp_path,
            get_database_location,
            set_database_location
        ])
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
