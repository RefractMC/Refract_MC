use std::env;
use std::path::PathBuf;

/// Call before startup creates worker threads because this can change the environment.
pub fn configure_frame_transport() {
    let chosen_by_user = env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_some()
        || env::var_os("WEBKIT_DMABUF_RENDERER_FORCE_SHM").is_some();
    if chosen_by_user || gpu_transport_is_safe(webkit_version(), on_wayland()) {
        return;
    }
    env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
}

/// Shared memory copies every frame through the CPU. GPU buffers avoid that, but
/// before WebKitGTK 2.54.2 they can crash on NVIDIA under Wayland (WebKit bug
/// 324551). On X11 allocating them can still fail.
fn gpu_transport_is_safe(webkit: (u32, u32, u32), wayland: bool) -> bool {
    wayland && webkit >= (2, 54, 2)
}

/// Query the loaded library, which can differ from the build host's version.
fn webkit_version() -> (u32, u32, u32) {
    unsafe {
        (
            webkit2gtk_sys::webkit_get_major_version(),
            webkit2gtk_sys::webkit_get_minor_version(),
            webkit2gtk_sys::webkit_get_micro_version(),
        )
    }
}

/// GTK has not opened a display yet, so read the variables it will choose from.
/// A missing socket makes GTK fall back to X11, where GPU buffers can still fail.
fn on_wayland() -> bool {
    let wayland_allowed =
        env::var("GDK_BACKEND").map_or(true, |backends| backends.starts_with("wayland"));
    wayland_allowed && wayland_socket().is_some_and(|socket| socket.exists())
}

/// `WAYLAND_DISPLAY` is a socket name under `XDG_RUNTIME_DIR`, or an absolute path.
fn wayland_socket() -> Option<PathBuf> {
    let display = PathBuf::from(env::var_os("WAYLAND_DISPLAY")?);
    if display.is_absolute() {
        return Some(display);
    }
    Some(PathBuf::from(env::var_os("XDG_RUNTIME_DIR")?).join(display))
}

#[cfg(test)]
mod tests {
    use super::gpu_transport_is_safe;

    #[test]
    fn gpu_transport_needs_wayland_and_a_fixed_webkit() {
        assert!(gpu_transport_is_safe((2, 54, 2), true));
        assert!(gpu_transport_is_safe((2, 56, 0), true));
        assert!(!gpu_transport_is_safe((2, 54, 1), true));
        assert!(!gpu_transport_is_safe((2, 52, 6), true));
        assert!(!gpu_transport_is_safe((2, 54, 2), false));
    }
}
