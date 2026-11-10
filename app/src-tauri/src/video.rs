use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Serialize)]
pub struct MonitorDescriptor {
    name: String,
    width: u32,
    height: u32,
    is_primary: bool,
}

#[tauri::command]
pub async fn get_available_monitors(app: AppHandle) -> Result<Vec<MonitorDescriptor>, String> {
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let primary = app.primary_monitor().ok().flatten();

    Ok(monitors
        .iter()
        .map(|m| MonitorDescriptor {
            name: m
                .name()
                .map(|s| s.to_string())
                .unwrap_or_else(|| "Écran inconnu".to_string()),
            width: m.size().width,
            height: m.size().height,
            is_primary: primary.as_ref().is_some_and(|p| p.name() == m.name()),
        })
        .collect())
}

#[tauri::command]
pub async fn open_projection_window(
    app: AppHandle,
    monitor_name: Option<String>,
) -> Result<(), String> {
    log::info!("Opening projection window - {:?}", monitor_name);
    // 1. Vérifier si la fenêtre existe déjà
    if app.get_webview_window("projection").is_some() {
        // On sort silencieusement si la fenêtre est déjà là
        return Ok(());
    }

    // 2. Recupérer les écrans disponibles
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let main_monitor = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok())
        .flatten();

    // 2. Recherche du moniteur cible
    let target_monitor = monitors.iter().find(|&m| {
        match &monitor_name {
            // Cas A : L'utilisateur a choisi un écran spécifique par son nom
            Some(name) => m.name() == Some(name),

            // Cas B : Pas de choix, on cherche le premier écran qui n'est pas le principal
            None => match (&main_monitor, Some(m)) {
                (Some(main), Some(target)) => main.name() != target.name(),
                _ => false, // Si on n'arrive pas à déterminer, on ne valide pas ce moniteur
            },
        }
    });

    let monitor = target_monitor.ok_or("Écran cible non trouvé")?;
    let pos = monitor.position();
    let size = monitor.size();

    let is_external = match (&main_monitor, Some(monitor)) {
        (Some(main), Some(target)) => main.name() != target.name(),
        _ => false,
    };

    // 6. Construction de la fenêtre
    let mut builder =
        WebviewWindowBuilder::new(&app, "projection", WebviewUrl::App("/projection".into()))
            .title("StageCraft Projection")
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
