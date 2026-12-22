#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, RunEvent};

struct BackendChild(Mutex<Option<Child>>);

fn spawn_backend(app_dir: &std::path::Path) -> Result<(Child, String), String> {
    let server_py = app_dir.join("server.py");
    let py = if cfg!(windows) { "pythonw" } else { "python3" };
    let mut cmd = Command::new(py);
    cmd.args(["-u"])
        .arg(&server_py)
        .args(["--host", "127.0.0.1", "--port", "0", "--desktop-mode"])
        .current_dir(app_dir)
        .env("PYTHONUTF8", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("Failed to start Python backend: {e}"))?;
    let stdout = child.stdout.take().ok_or("Missing stdout pipe")?;
    let reader = BufReader::new(stdout);
    for line in reader.lines().flatten() {
        let trimmed = line.trim();
        if let Some(url) = trimmed.strip_prefix("READY ") {
            return Ok((child, url.trim().to_string()));
        }
    }
    Err("Backend exited before emitting READY URL".to_string())
}

fn main() {
    let app = tauri::Builder::default()
        .manage(BackendChild(Mutex::new(None)))
        .setup(|app| {
            let res_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
            let app_dir = res_dir.join("app");
            let (child, url) = spawn_backend(&app_dir)?;
            *app.state::<BackendChild>().0.lock().unwrap() = Some(child);
            if let Some(win) = app.get_webview_window("main") {
                let parsed = url.parse().map_err(|e| format!("Bad URL: {e}"))?;
                win.navigate(parsed).map_err(|e| e.to_string())?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Paper Workbench Tauri app");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(mut child) = app_handle.state::<BackendChild>().0.lock().unwrap().take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    });
}
