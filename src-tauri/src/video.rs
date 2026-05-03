use tauri::{AppHandle, WebviewWindowBuilder, WebviewUrl, Manager};

#[tauri::command]
pub async fn open_projection_window(app: AppHandle) -> Result<(), String> {
    // 1. Vérifier si la fenêtre existe déjà
    if app.get_webview_window("projection").is_some() {
        // On sort silencieusement si la fenêtre est déjà là
        return Ok(());
    }

    // 2. Identifier l'écran actuel (celui de la fenêtre principale)
    let main_window = app.get_webview_window("main")
        .ok_or("Fenêtre principale non trouvée")?;
    let current_monitor = main_window.current_monitor()
        .map_err(|e| e.to_string())?;

    // 3. Récupérer tous les écrans
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;

    // 4. Chercher un écran qui n'est pas l'actuel
    let target_monitor = monitors.iter().find(|&m| {
        // On compare les noms ou les positions pour être sûr que c'est un écran différent
        match (&current_monitor, Some(m)) {
            (Some(curr), Some(target)) => curr.name() != target.name(),
            _ => false
        }
    });

    // 5. Définir les paramètres selon si on a trouvé un écran secondaire ou non
    let (monitor_to_use, is_external) = match target_monitor {
        Some(m) => (m, true), // On a trouvé un autre écran
        None => (current_monitor.as_ref().ok_or("Aucun écran détecté")?, false), // On reste sur le même
    };

    let pos = monitor_to_use.position();
    let size = monitor_to_use.size();

    // 6. Construction de la fenêtre
    let mut builder = WebviewWindowBuilder::new(&app, "projection", WebviewUrl::App("/projection".into()))
        .title("Stage-Craft Projection")
        .position(pos.x as f64, pos.y as f64)
        .inner_size(size.width as f64, size.height as f64);
    

    if is_external {
        // Mode projection sur écran secondaire
        builder = builder
            .fullscreen(true)
            .decorations(false)
            .always_on_top(true);
    } else {
        // Mode fenêtré (un seul écran disponible)
        // On réduit un peu la taille pour ne pas recouvrir toute l'interface principale
        builder = builder
            .inner_size(800.0, 600.0)
            .fullscreen(false)
            .decorations(true)
            .always_on_top(false);
    }

    builder.build().map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub async fn close_projection_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("projection") {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}