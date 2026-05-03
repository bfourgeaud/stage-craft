use tauri::{AppHandle, WebviewWindowBuilder, WebviewUrl, Manager};

#[tauri::command]
pub async fn open_projection_window(app: AppHandle) -> Result<(), String> {
    // 1. Récupérer les écrans disponibles
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    
    // 2. Choisir le deuxième écran (s'il existe)
    let target_monitor = monitors.get(1).or(monitors.get(0)).unwrap();
    let pos = target_monitor.position();
    let size = target_monitor.size();

    // 3. Créer la fenêtre
    if app.get_webview_window("projection").is_none() {
        let _window = WebviewWindowBuilder::new(&app, "projection", WebviewUrl::App("/projection".into()))
            .title("Stage-Craft Projection")
            .position(pos.x as f64, pos.y as f64)
            .inner_size(size.width as f64, size.height as f64)
            .fullscreen(true)
            .decorations(false)
            .always_on_top(true) // Optionnel, mais recommandé en régie
            .build()
            .map_err(|e| e.to_string())?;
    }
    
    Ok(())
}

#[tauri::command]
pub async fn close_projection_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("projection") {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}