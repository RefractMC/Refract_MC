//! Transparency is fixed at window creation. On Linux an RGBA window forces
//! GTK to read frames back through the CPU, so only request one when needed.
//! Other platforms keep live switching between opaque and see-through themes.

use serde_json::Value;
use tauri::{App, AppHandle, Manager, WebviewWindowBuilder};

const MAIN_WINDOW: &str = "main";
const DISABLE_ENV: &str = "REFRACT_DISABLE_WINDOW_TRANSPARENCY";
const CONFIG_KEY: &str = "windowTransparency";

// Static text only; nothing user-controlled is interpolated into page script.
#[cfg(any(target_os = "windows", target_os = "macos"))]
const TRANSPARENT_INIT_SCRIPT: &str =
    "window.__REFRACT_WINDOW_TRANSPARENT__ = true; window.__REFRACT_WINDOW_BLUR__ = true;";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
const TRANSPARENT_INIT_SCRIPT: &str = "window.__REFRACT_WINDOW_TRANSPARENT__ = true;";

pub fn create_main_window(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    let window_config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .ok_or("The main window is missing from the application configuration.")?;
    let mut builder = WebviewWindowBuilder::from_config(app.handle(), window_config)?;
    let config = crate::config::read().ok();
    let allowed = transparency_allowed(std::env::var(DISABLE_ENV).ok().as_deref(), config.as_ref());
    #[cfg(target_os = "linux")]
    let allowed = {
        builder = builder.initialization_script(
            "window.__REFRACT_THEME_AT_STARTUP__ = true; window.__REFRACT_WINDOW_FRAME__ = true;",
        );
        allowed
            && config.as_ref().is_some_and(|config| {
                theme_needs_transparency(config, || crate::theme::theme_list().unwrap_or_default())
            })
    };
    if allowed {
        builder = builder
            .transparent(true)
            .initialization_script(TRANSPARENT_INIT_SCRIPT);
    }
    let window = builder.build()?;
    #[cfg(target_os = "linux")]
    {
        // The page sends its own color once it applies the theme. Until then the snapshot
        // the page saved last time is the closest guess.
        let background = (!allowed).then(|| {
            config
                .as_ref()
                .and_then(startup_frame_color)
                .unwrap_or(DEFAULT_FRAME_COLOR)
        });
        crate::linux_frame::install(&window, window_config, [background; 4])?;
    }
    #[cfg(not(target_os = "linux"))]
    let _ = window;
    Ok(())
}

/// The title bar color of the built-in dark theme.
#[cfg(target_os = "linux")]
const DEFAULT_FRAME_COLOR: [u8; 3] = [0x13, 0x13, 0x1c];

#[cfg(target_os = "linux")]
fn startup_frame_color(config: &Value) -> Option<[u8; 3]> {
    let snapshot = &config["startupTheme"];
    if snapshot["id"] != config["activeThemeId"] {
        return None;
    }
    hex_rgb(snapshot["background"].as_str()?)
}

/// The color channels of #RGB, #RGBA, #RRGGBB or #RRGGBBAA, without the alpha.
#[cfg(target_os = "linux")]
fn hex_rgb(color: &str) -> Option<[u8; 3]> {
    let digits = color.trim().strip_prefix('#')?;
    if !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let channel = |hex: &str| u8::from_str_radix(hex, 16).ok();
    match digits.len() {
        3 | 4 => {
            let short = |index: usize| channel(&digits[index..=index]).map(|value| value * 17);
            Some([short(0)?, short(1)?, short(2)?])
        }
        6 | 8 => Some([
            channel(&digits[0..2])?,
            channel(&digits[2..4])?,
            channel(&digits[4..6])?,
        ]),
        _ => None,
    }
}

/// The colors under the page's rounded corners on Linux, clockwise from the top left, and
/// the resting color of the close button's cross, which GTK draws while it is hovered. None
/// leaves a corner clear. Other platforms draw no frame of their own.
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn window_set_frame_corners(
    app: AppHandle,
    corners: [Option<[u8; 3]>; 4],
    cross: [u8; 3],
) -> Result<(), String> {
    crate::linux_frame::set_corners(&app, corners, cross)
}

/// The radius of the window's rounded corners. Changes arrive as `window-corner-radius`.
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn window_corner_radius() -> i32 {
    crate::linux_frame::current_corner_radius()
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn window_corner_radius() -> i32 {
    0
}

/// The hovered close button's width and height on Linux, which draws its hover natively, or
/// None when the pointer leaves.
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn window_set_close_hover(app: AppHandle, size: Option<[f64; 2]>) -> Result<(), String> {
    crate::linux_frame::set_close_hover(&app, size)
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn window_set_close_hover(_size: Option<[f64; 2]>) -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn window_set_frame_corners(
    _corners: [Option<[u8; 3]>; 4],
    _cross: [u8; 3],
) -> Result<(), String> {
    Ok(())
}

/// An unreadable config keeps the default, so a damaged file cannot change
/// how the window is created.
fn transparency_allowed(disable: Option<&str>, config: Option<&Value>) -> bool {
    let env_allows = disable.is_none_or(|value| matches!(value.trim(), "" | "0" | "false"));
    let setting_allows = config
        .and_then(|config| config.get(CONFIG_KEY))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    env_allows && setting_allows
}

#[cfg(target_os = "linux")]
fn theme_needs_transparency(config: &Value, load_themes: impl FnOnce() -> Vec<Value>) -> bool {
    let Some(id) = config["activeThemeId"].as_str() else {
        return false;
    };
    if matches!(id, "" | "dark" | "light" | "system") {
        return false;
    }

    // The editor stores themes in WebView storage. Prefer its matching snapshot
    // over a potentially older installed file with the same ID.
    let snapshot = &config["startupTheme"];
    if snapshot["id"] == id {
        return snapshot["background"]
            .as_str()
            .is_some_and(has_translucent_alpha);
    }
    load_themes()
        .iter()
        .find(|theme| theme["id"] == id)
        .and_then(|theme| theme["colors"]["bg-base"].as_str())
        .is_some_and(has_translucent_alpha)
}

/// Match colorAlpha in theme-color.ts. Only #RGBA and #RRGGBBAA carry alpha.
#[cfg(target_os = "linux")]
fn has_translucent_alpha(color: &str) -> bool {
    let Some(digits) = color.trim().strip_prefix('#') else {
        return false;
    };
    if !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return false;
    }
    match digits.len() {
        4 => !digits[3..].eq_ignore_ascii_case("f"),
        8 => !digits[6..].eq_ignore_ascii_case("ff"),
        _ => false,
    }
}

/// `blur` turns the platform's blur-behind material on or off; without it the
/// window is clear and the desktop shows through sharply. `dark` picks the
/// material's tint on Windows to match the theme rather than the system.
#[tauri::command]
pub fn window_set_backdrop(app: AppHandle, blur: bool, dark: bool) -> Result<(), String> {
    let window = app
        .get_webview_window(MAIN_WINDOW)
        .ok_or("The launcher window is not available.")?;
    let effects = if blur {
        set_backdrop_tint(&window, dark);
        blur_effects()
    } else {
        None
    };
    window
        .set_effects(effects)
        .map_err(|_| "Could not update the window background effect.".to_string())
}

/// Mica is deliberately absent: it is an opaque material that only samples the
/// wallpaper, so the desktop never shows through it. Acrylic blurs whatever is
/// behind the window. Before 22H2 (build 22523) Acrylic falls back to an API
/// that lags while dragging or resizing, so older builds use plain blur.
#[cfg(target_os = "windows")]
fn blur_effects() -> Option<tauri::utils::config::WindowEffectsConfig> {
    use tauri::window::{Effect, EffectsBuilder};
    let effect = if windows_build().is_some_and(|build| build >= 22523) {
        Effect::Acrylic
    } else {
        Effect::Blur
    };
    Some(EffectsBuilder::new().effect(effect).build())
}

#[cfg(target_os = "macos")]
fn blur_effects() -> Option<tauri::utils::config::WindowEffectsConfig> {
    use tauri::window::{Effect, EffectState, EffectsBuilder};
    Some(
        EffectsBuilder::new()
            .effect(Effect::UnderWindowBackground)
            .state(EffectState::FollowsWindowActiveState)
            .build(),
    )
}

/// Linux has no portable backdrop API; any blur comes from the compositor.
#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
fn blur_effects() -> Option<tauri::utils::config::WindowEffectsConfig> {
    None
}

/// The Acrylic tint follows the window's dark-mode attribute, which otherwise
/// tracks the system theme. Setting it on the window alone leaves the webview's
/// `prefers-color-scheme`, and with it the System theme choice, untouched.
#[cfg(target_os = "windows")]
fn set_backdrop_tint(window: &tauri::WebviewWindow, dark: bool) {
    use std::mem::size_of;
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE};

    let Ok(hwnd) = window.hwnd() else { return };
    let value: i32 = dark.into();
    unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as _,
            DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
            (&value as *const i32).cast(),
            size_of::<i32>() as u32,
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn set_backdrop_tint(_window: &tauri::WebviewWindow, _dark: bool) {}

#[cfg(target_os = "windows")]
fn windows_build() -> Option<u32> {
    use std::mem::size_of;
    use windows_sys::Wdk::System::SystemServices::RtlGetVersion;
    use windows_sys::Win32::System::SystemInformation::OSVERSIONINFOW;

    let mut info = OSVERSIONINFOW {
        dwOSVersionInfoSize: size_of::<OSVERSIONINFOW>() as u32,
        ..Default::default()
    };
    (unsafe { RtlGetVersion(&mut info) } == 0).then_some(info.dwBuildNumber)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn escape_hatch_disables_transparency() {
        assert!(transparency_allowed(None, None));
        assert!(transparency_allowed(Some(""), None));
        assert!(transparency_allowed(Some("0"), None));
        assert!(transparency_allowed(Some("false"), None));
        assert!(!transparency_allowed(Some("1"), None));
        assert!(!transparency_allowed(Some("true"), None));
    }

    #[test]
    fn setting_disables_transparency() {
        assert!(transparency_allowed(None, Some(&json!({}))));
        assert!(transparency_allowed(
            None,
            Some(&json!({ "windowTransparency": true }))
        ));
        assert!(transparency_allowed(
            None,
            Some(&json!({ "windowTransparency": "no" }))
        ));
        assert!(!transparency_allowed(
            None,
            Some(&json!({ "windowTransparency": false }))
        ));
        assert!(!transparency_allowed(
            Some("1"),
            Some(&json!({ "windowTransparency": true }))
        ));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_valid_hex_with_non_opaque_alpha_is_translucent() {
        for color in ["#abc0", " #AbCe ", "#12345600", "#ABCDEFfE"] {
            assert!(has_translucent_alpha(color), "{color}");
        }
        for color in [
            "#abc",
            "#abcF",
            "#123456",
            "#123456Ff",
            "abcd",
            "#xyz0",
            "#1234567",
            "#abcé00",
            "rgba(0,0,0,0)",
            "",
        ] {
            assert!(!has_translucent_alpha(color), "{color}");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn frame_color_reads_the_snapshot_of_the_active_theme() {
        let mut config = json!({
            "activeThemeId": "dark",
            "startupTheme": {"id": "dark", "background": "#0f0f13"},
        });
        assert_eq!(startup_frame_color(&config), Some([0x0f, 0x0f, 0x13]));
        config["startupTheme"]["background"] = json!("#abc8");
        assert_eq!(startup_frame_color(&config), Some([0xaa, 0xbb, 0xcc]));
        config["startupTheme"]["background"] = json!("#12345680");
        assert_eq!(startup_frame_color(&config), Some([0x12, 0x34, 0x56]));
        config["startupTheme"]["background"] = json!("rgb(1, 2, 3)");
        assert_eq!(startup_frame_color(&config), None);
        config["startupTheme"]["background"] = json!("#abcé0");
        assert_eq!(startup_frame_color(&config), None);
        config["activeThemeId"] = json!("light");
        config["startupTheme"]["background"] = json!("#0f0f13");
        assert_eq!(startup_frame_color(&config), None);
        assert_eq!(startup_frame_color(&json!({})), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_the_selected_custom_background_enables_transparency() {
        for id in [json!("dark"), json!("light"), json!("system"), Value::Null] {
            assert!(!theme_needs_transparency(
                &json!({"activeThemeId": id}),
                || panic!()
            ));
        }
        let mut config = json!({"activeThemeId": "glass"});
        let themes = || {
            vec![
                json!({"id": "solid", "colors": {"bg-base": "#000"}}),
                json!({"id": "glass", "colors": {"bg-base": "#0008"}}),
            ]
        };
        assert!(!theme_needs_transparency(&config, Vec::new));
        assert!(theme_needs_transparency(&config, themes));
        config["startupTheme"] = json!({"id": "glass", "background": "#123456ff"});
        assert!(!theme_needs_transparency(&config, themes));
        config["startupTheme"]["background"] = json!("#12345680");
        assert!(theme_needs_transparency(&config, Vec::new));
        config["activeThemeId"] = json!("solid");
        assert!(!theme_needs_transparency(&config, themes));
    }
}
