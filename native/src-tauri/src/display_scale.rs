use std::{
    fs, io,
    path::PathBuf,
    sync::atomic::{AtomicU16, Ordering},
};

use tauri::{
    AppHandle, Manager, WebviewWindow,
    menu::{CheckMenuItem, CheckMenuItemBuilder, MenuEvent, Submenu},
};

const SYSTEM_SCALE: u16 = 100;
const SCALE_OPTIONS: [u16; 5] = [SYSTEM_SCALE, 125, 150, 175, 200];

#[cfg(target_os = "macos")]
fn page_zoom_supported() -> bool {
    objc2::available!(macos = 11.0)
}

#[cfg(not(target_os = "macos"))]
fn page_zoom_supported() -> bool {
    true
}

struct ScalePreference {
    path: Option<PathBuf>,
    percent: AtomicU16,
}

impl ScalePreference {
    fn open(path: Option<PathBuf>) -> Self {
        let percent = path
            .as_ref()
            .and_then(|path| fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<u16>(&bytes).ok())
            .filter(|percent| SCALE_OPTIONS.contains(percent))
            .unwrap_or(SYSTEM_SCALE);
        Self {
            path,
            percent: AtomicU16::new(percent),
        }
    }

    fn current(&self) -> u16 {
        self.percent.load(Ordering::Relaxed)
    }

    fn zoom_factor(&self) -> f64 {
        // The WebView applies monitor DPI separately from page zoom.
        f64::from(self.current()) / 100.0
    }

    fn set(&self, percent: u16) -> io::Result<()> {
        self.percent.store(percent, Ordering::Relaxed);
        let Some(path) = &self.path else {
            return Ok(());
        };
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let temporary = path.with_extension("tmp");
        fs::write(&temporary, serde_json::to_vec(&percent)?)?;
        fs::rename(temporary, path)?;
        Ok(())
    }
}

struct DisplayScaleMenu {
    preference: ScalePreference,
    items: Vec<(u16, CheckMenuItem<tauri::Wry>)>,
}

impl DisplayScaleMenu {
    fn apply(&self, window: &WebviewWindow) {
        if page_zoom_supported()
            && let Err(error) = window.set_zoom(self.preference.zoom_factor())
        {
            eprintln!("failed to set display scale on {}: {error}", window.label());
        }
    }
}

pub(crate) fn build_menu(app: &AppHandle) -> tauri::Result<Submenu<tauri::Wry>> {
    let path = app
        .path()
        .app_config_dir()
        .ok()
        .map(|directory| directory.join("display-scale.json"));
    let preference = ScalePreference::open(path);
    let menu = Submenu::new(app, "显示缩放", page_zoom_supported())?;
    let mut items = Vec::with_capacity(SCALE_OPTIONS.len());
    for percent in SCALE_OPTIONS {
        let label = if percent == SYSTEM_SCALE {
            "跟随系统（100%）".to_owned()
        } else {
            format!("{percent}%")
        };
        let item = CheckMenuItemBuilder::with_id(format!("display-scale-{percent}"), label)
            .checked(percent == preference.current())
            .build(app)?;
        menu.append(&item)?;
        items.push((percent, item));
    }
    app.manage(DisplayScaleMenu { preference, items });
    Ok(menu)
}

pub(crate) fn handle_menu_event(app: &AppHandle, event: &MenuEvent) {
    let display = app.state::<DisplayScaleMenu>();
    let Some((percent, _)) = display
        .items
        .iter()
        .find(|(_, item)| item.id() == event.id())
    else {
        return;
    };
    if let Err(error) = display.preference.set(*percent) {
        eprintln!("failed to save display scale: {error}");
    }
    for (option, item) in &display.items {
        if let Err(error) = item.set_checked(option == percent) {
            eprintln!("failed to update display scale menu: {error}");
        }
    }
    for window in app.webview_windows().values() {
        display.apply(window);
    }
}

pub(crate) fn apply_to_new_window(window: &WebviewWindow) {
    // New game windows can be built on a background thread. Read the current
    // selection on the UI thread so a queued apply cannot restore an older zoom.
    let opened = window.clone();
    if let Err(error) = window.run_on_main_thread(move || {
        opened.state::<DisplayScaleMenu>().apply(&opened);
    }) {
        eprintln!(
            "failed to initialize display scale on {}: {error}",
            window.label()
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn missing_preference_uses_system_scale() {
        assert_eq!(ScalePreference::open(None).zoom_factor(), 1.0);
    }

    #[test]
    fn display_scale_survives_restart_and_can_be_reset() {
        let directory = std::env::temp_dir().join(format!(
            "lro-display-scale-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = directory.join("display-scale.json");
        let preference = ScalePreference::open(Some(path.clone()));

        preference.set(150).unwrap();
        assert_eq!(preference.zoom_factor(), 1.5);
        let restored = ScalePreference::open(Some(path.clone()));
        assert_eq!(restored.zoom_factor(), 1.5);

        restored.set(100).unwrap();
        assert_eq!(ScalePreference::open(Some(path.clone())).zoom_factor(), 1.0);

        std::fs::write(&path, "127").unwrap();
        assert_eq!(ScalePreference::open(Some(path.clone())).zoom_factor(), 1.0);
        std::fs::write(&path, "invalid JSON").unwrap();
        assert_eq!(ScalePreference::open(Some(path.clone())).zoom_factor(), 1.0);

        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
}
