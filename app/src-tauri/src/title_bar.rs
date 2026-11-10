//! Couleurs de la barre de titre native.
//!
//! La barre reste celle de l'OS (ancrage Windows, redimensionnement, boutons).
//! Windows 11 permet d'en choisir la couleur exacte ; ailleurs, on s'en tient
//! au thème sombre déclaré dans `tauri.conf.json`.

#[cfg(windows)]
pub fn apply_app_colors(window: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_TEXT_COLOR: u32 = 36;

    // Format COLORREF : 0x00BBGGRR.
    const CAPTION_COLOR: u32 = 0x0007_0605; // --background de globals.css
    const TEXT_COLOR: u32 = 0x00E8_E8E8; // --foreground de globals.css

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            attribute: u32,
            value: *const c_void,
            value_size: u32,
        ) -> i32;
    }

    let hwnd = match window.hwnd() {
        Ok(hwnd) => hwnd.0,
        Err(e) => {
            log::warn!("[Window] Handle de fenêtre indisponible: {}", e);
            return;
        }
    };

    for (attribute, color) in [
        (DWMWA_CAPTION_COLOR, CAPTION_COLOR),
        (DWMWA_TEXT_COLOR, TEXT_COLOR),
    ] {
        // SAFETY: `hwnd` vient d'une fenêtre vivante et `color` reste valide
        // pendant cet appel synchrone, qui lit exactement `size_of::<u32>()` octets.
        let result = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                attribute,
                std::ptr::from_ref(&color).cast(),
                std::mem::size_of::<u32>() as u32,
            )
        };
        // Attendu sur Windows 10, qui ne connaît pas ces attributs.
        if result != 0 {
            log::warn!(
                "[Window] Couleur de barre de titre refusée (attribut {}): 0x{:08X}",
                attribute,
                result
            );
        }
    }
}

#[cfg(not(windows))]
pub fn apply_app_colors(_window: &tauri::WebviewWindow) {}
