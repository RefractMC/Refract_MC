use std::cell::{Cell, RefCell};
use std::f64::consts::{FRAC_PI_2, PI};
use std::sync::atomic::{AtomicI32, Ordering};

use gtk::{cairo, prelude::*};
use tauri::utils::config::WindowConfig;
use tauri::{AppHandle, Emitter, WebviewWindow};

pub const CORNER_RADIUS_EVENT: &str = "window-corner-radius";

/// The color under each rounded corner, clockwise from the top left. None leaves a corner
/// clear, for a see-through page.
pub type Corners = [Option<[u8; 3]>; 4];

/// Premultiplied red, green, blue and alpha from 0 to 1, so a clear corner can blend too.
type Paint = [f64; 4];

/// The page's close button hover color, #c42b1c as its hover brightness filter shows it, and
/// its fade.
const CLOSE_RED: [u8; 3] = [0xd8, 0x2f, 0x1f];
const CLOSE_FADE_US: i64 = 80_000;

/// The page draws its title bar, but GTK draws the edge of the top right corner, and the two
/// reach the screen a frame apart. GTK cannot paint over the page either. So while the close
/// button is hovered, or fading back, the page's clip leaves out its rectangle and GTK draws
/// the whole button there, and the red, the cross and the corner change in the same frame.
/// At rest the page draws it, so a dialog's backdrop still covers it.
struct CloseHover {
    /// The button's width and height. It sits at the top right of the page.
    size: (f64, f64),
    /// How far the hover has faded in, from 0 to 1.
    shown: f64,
    target: f64,
    /// The frame clock time the running fade started at, once drawn, and `shown` then.
    fade: Option<(Option<i64>, f64)>,
}

thread_local! {
    // GTK objects can only be used on the main thread.
    static CONTENT: RefCell<Option<gtk::Box>> = const { RefCell::new(None) };
    static CORNERS: Cell<Corners> = const { Cell::new([None; 4]) };
    /// The resting color of the close button's cross, the page's --ink-3.
    static CROSS: Cell<[u8; 3]> = const { Cell::new([0x55, 0x55, 0x6a]) };
    static CLOSE: RefCell<CloseHover> = const {
        RefCell::new(CloseHover { size: (0.0, 0.0), shown: 0.0, target: 0.0, fade: None })
    };
}

/// The radius GTK rounds the window with right now: 0 when maximized, tiled, fullscreen or
/// on X11 without a compositor.
static CORNER_RADIUS: AtomicI32 = AtomicI32::new(0);

/// Gives the window the rounded corners, shadow and resize edges GTK draws for native apps,
/// while the page keeps drawing the title bar. Call before the window is shown, because
/// adding a title bar to a window that is already on screen makes GTK tear it down and warn.
/// `corners` are the colors to start with, until the page sends its own.
pub fn install(
    window: &WebviewWindow,
    config: &WindowConfig,
    corners: Corners,
) -> tauri::Result<()> {
    let screen = gtk::gdk::Screen::default().expect("GTK opens a display before setup runs");
    let frame = gtk::CssProvider::new();
    frame
        .load_from_data(include_bytes!("linux_frame.css"))
        .expect("parse the bundled frame stylesheet");
    gtk::StyleContext::add_provider_for_screen(
        &screen,
        &frame,
        gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
    );
    CORNERS.set(corners);

    let content = window.default_vbox()?;
    CONTENT.with(|slot| slot.replace(Some(content.clone())));
    // GTK counts the shadow toward a window's minimum size, so the configured minimum
    // has to sit on the content instead or the window shrinks below it.
    if let (Some(width), Some(height)) = (config.min_width, config.min_height) {
        content.set_size_request(width as i32, height as i32);
    }

    let page = window.clone();
    let window = window.gtk_window()?;
    let (x, y) = window.position();
    window.style_context().add_class("refract-frame");
    CORNER_RADIUS.store(corner_radius(&window.style_context()), Ordering::Relaxed);
    // Tao makes a transparent window app-paintable, and GTK then skips its frame entirely.
    // The frame stylesheet replaces the theme's background that this flag was keeping out.
    window.set_app_paintable(false);
    // GTK draws its frame only around a window that has a title bar widget. An event box
    // has no height of its own. Tao already adds one on Wayland.
    if window.titlebar().is_none() {
        window.set_titlebar(Some(&gtk::EventBox::new()));
    }
    window.set_decorated(true);
    // Tao centered the window before it had a shadow. Moving it again lets GTK account
    // for the shadow, which X11 includes in the window's position.
    window.move_(x, y);

    // GTK picks between csd and solid-csd only once. When an X11 compositor stops later,
    // as KWin does for fullscreen games, the shadow would turn into a solid black band.
    let framed = window.downgrade();
    screen.connect_composited_changed(move |screen| {
        let Some(window) = framed.upgrade() else {
            return;
        };
        let style = window.style_context();
        if screen.is_composited() && style.has_class("csd") {
            style.remove_class("solid-csd");
            return;
        }
        style.add_class("solid-csd");
    });

    // The page rounds its own corner controls and outline to match the clip. GTK can restyle
    // the window before it applies a new maximized or tiled state, so the radius is reported
    // from here, where it is actually used.
    content.connect_draw(move |content, cr| {
        let window = content.toplevel().expect("the content sits in a window");
        let radius = corner_radius(&window.style_context());
        if CORNER_RADIUS.swap(radius, Ordering::Relaxed) != radius {
            if let Err(error) = page.emit(CORNER_RADIUS_EVENT, radius) {
                crate::log::log_line("warn", "window-frame", &error.to_string());
            }
        }
        if let Err(error) = draw_frame(content, cr, radius) {
            crate::log::log_line("warn", "window-frame", &error.to_string());
        }
        gtk::glib::Propagation::Stop
    });
    Ok(())
}

pub fn current_corner_radius() -> i32 {
    CORNER_RADIUS.load(Ordering::Relaxed)
}

fn corner_radius(style: &gtk::StyleContext) -> i32 {
    style
        .style_property_for_state("border-radius", style.state())
        .get::<i32>()
        .expect("GTK reports border-radius as an integer")
}

/// Repaints the corners, and the close button's cross, when the page changes theme.
pub fn set_corners(app: &AppHandle, corners: Corners, cross: [u8; 3]) -> Result<(), String> {
    app.run_on_main_thread(move || {
        let cross_changed = CROSS.replace(cross) != cross;
        if CORNERS.replace(corners) == corners && !cross_changed {
            return;
        }
        CONTENT.with(|content| {
            if let Some(content) = content.borrow().as_ref() {
                content.queue_draw();
            }
        });
    })
    .map_err(|_| "Could not update the window frame color.".to_string())
}

/// Starts the close button's hover with its size, or ends it with None, fading either way.
pub fn set_close_hover(app: &AppHandle, size: Option<[f64; 2]>) -> Result<(), String> {
    app.run_on_main_thread(move || {
        let Some(content) = CONTENT.with(|slot| slot.borrow().clone()) else {
            return;
        };
        let start_ticking = CLOSE.with(|hover| {
            let mut hover = hover.borrow_mut();
            if let Some([width, height]) = size {
                hover.size = (width, height);
            }
            let target = if size.is_some() { 1.0 } else { 0.0 };
            if hover.target == target {
                return false;
            }
            hover.target = target;
            let ticking = hover.fade.is_some();
            hover.fade = Some((None, hover.shown));
            !ticking
        });
        if start_ticking {
            content.add_tick_callback(|content, clock| {
                let done = CLOSE.with(|hover| {
                    let mut hover = hover.borrow_mut();
                    let Some((start, from)) = hover.fade else {
                        return true;
                    };
                    let now = clock.frame_time();
                    let start = start.unwrap_or(now);
                    let progress = ((now - start) as f64 / CLOSE_FADE_US as f64).min(1.0);
                    hover.shown = from + (hover.target - from) * progress;
                    hover.fade = (progress < 1.0).then_some((Some(start), from));
                    hover.fade.is_none()
                });
                content.queue_draw();
                if done {
                    gtk::glib::ControlFlow::Break
                } else {
                    gtk::glib::ControlFlow::Continue
                }
            });
        }
    })
    .map_err(|_| "Could not update the close button.".to_string())
}

fn paint(color: Option<[u8; 3]>) -> Paint {
    match color {
        Some([red, green, blue]) => {
            let channel = |value: u8| f64::from(value) / 255.0;
            [channel(red), channel(green), channel(blue), 1.0]
        }
        None => [0.0; 4],
    }
}

fn blend(from: Paint, to: Paint, amount: f64) -> Paint {
    std::array::from_fn(|channel| from[channel] + (to[channel] - from[channel]) * amount)
}

fn draw_frame(content: &gtk::Box, cr: &cairo::Context, radius: i32) -> Result<(), cairo::Error> {
    let (lit, target, size) = CLOSE.with(|hover| {
        let hover = hover.borrow();
        (hover.shown, hover.target, hover.size)
    });
    let width = content.allocated_width();
    let button = (lit > 0.0 || target > 0.0).then(|| {
        let (button_width, button_height) = (size.0.ceil() as i32, size.1.ceil() as i32);
        cairo::RectangleInt::new(width - button_width, 0, button_width, button_height)
    });

    let corners = CORNERS.get().map(paint);
    let mut edges = corners;
    edges[1] = blend(corners[1], paint(Some(CLOSE_RED)), lit);
    paint_corners(cr, content, radius, edges)?;

    let region = corner_region(content, radius)?;
    let page = region.copy();
    if let Some(button) = &button {
        page.subtract_rectangle(button)?;
    }
    cr.save()?;
    clip_to(cr, &page);
    for child in content.children() {
        content.propagate_draw(&child, cr);
    }
    cr.restore()?;

    let Some(button) = button else {
        return Ok(());
    };
    region.intersect_rectangle(&button)?;
    cr.save()?;
    clip_to(cr, &region);
    let result = paint_close_button(cr, button, corners[1], lit, radius > 0);
    cr.restore()?;
    result
}

/// Repeats the page's close button: the title bar color, the red fading in over it, the
/// outline the page draws along a rounded window's edge, and the 10 pixel cross, 1.2 wide,
/// fading from its resting color to white.
fn paint_close_button(
    cr: &cairo::Context,
    button: cairo::RectangleInt,
    title_bar: Paint,
    lit: f64,
    outlined: bool,
) -> Result<(), cairo::Error> {
    let (x, y) = (f64::from(button.x()), f64::from(button.y()));
    let (width, height) = (f64::from(button.width()), f64::from(button.height()));
    let [r, g, b, alpha] = blend(title_bar, paint(Some(CLOSE_RED)), lit);
    if alpha > 0.0 {
        cr.rectangle(x, y, width, height);
        cr.set_source_rgba(r / alpha, g / alpha, b / alpha, alpha);
        cr.fill()?;
    }
    if outlined {
        cr.rectangle(x, y, width, 1.0);
        cr.rectangle(x + width - 1.0, y + 1.0, 1.0, height - 1.0);
        cr.set_source_rgba(1.0, 1.0, 1.0, 0.07);
        cr.fill()?;
    }
    let [r, g, b, _] = blend(paint(Some(CROSS.get())), [1.0; 4], lit);
    let (center_x, center_y) = (x + width / 2.0, y + height / 2.0);
    // The page's cross is an SVG that cuts the line ends at its 10 pixel box.
    cr.rectangle(center_x - 5.0, center_y - 5.0, 10.0, 10.0);
    cr.clip();
    cr.move_to(center_x - 5.0, center_y - 5.0);
    cr.line_to(center_x + 5.0, center_y + 5.0);
    cr.move_to(center_x + 5.0, center_y - 5.0);
    cr.line_to(center_x - 5.0, center_y + 5.0);
    cr.set_source_rgb(r, g, b);
    cr.set_line_width(1.2);
    cr.stroke()
}

/// The clip below drops every pixel the curve only partly covers. Each of those pixels gets
/// the color of what the page shows in its corner, faded by how much the curve covers it, so
/// the edge blends into the desktop instead of showing a dark line. Clearing the window's
/// own background is left to the frame stylesheet.
fn paint_corners(
    cr: &cairo::Context,
    content: &gtk::Box,
    radius: i32,
    corners: [Paint; 4],
) -> Result<(), cairo::Error> {
    if radius == 0 {
        return Ok(());
    }
    let (width, height) = (
        f64::from(content.allocated_width()),
        f64::from(content.allocated_height()),
    );
    let r = f64::from(radius);
    let squares = [
        (0.0, 0.0),
        (width - r, 0.0),
        (width - r, height - r),
        (0.0, height - r),
    ];
    for ([red, green, blue, alpha], (x, y)) in corners.into_iter().zip(squares) {
        if alpha <= 0.0 {
            continue;
        }
        cr.save()?;
        cr.rectangle(x, y, r, r);
        cr.clip();
        cr.new_sub_path();
        cr.arc(width - r, r, r, -FRAC_PI_2, 0.0);
        cr.arc(width - r, height - r, r, 0.0, FRAC_PI_2);
        cr.arc(r, height - r, r, FRAC_PI_2, PI);
        cr.arc(r, r, r, PI, 3.0 * FRAC_PI_2);
        cr.close_path();
        cr.set_source_rgba(red / alpha, green / alpha, blue / alpha, alpha);
        cr.fill()?;
        cr.restore()?;
    }
    Ok(())
}

/// GTK does not clip the page to the window's rounded corners. The clip is built from whole
/// pixel rectangles because GDK copies the page straight from the GPU only through those, and
/// any curve makes it read every frame back through the CPU. The smooth edge comes from
/// paint_corners.
fn corner_region(content: &gtk::Box, radius: i32) -> Result<cairo::Region, cairo::Error> {
    let (width, height) = (content.allocated_width(), content.allocated_height());
    let region = cairo::Region::create();
    for row in 0..radius {
        let inset = corner_inset(radius, row);
        for y in [row, height - 1 - row] {
            region.union_rectangle(&cairo::RectangleInt::new(inset, y, width - 2 * inset, 1))?;
        }
    }
    region.union_rectangle(&cairo::RectangleInt::new(
        0,
        radius,
        width,
        height - 2 * radius,
    ))?;
    Ok(region)
}

fn clip_to(cr: &cairo::Context, region: &cairo::Region) {
    for index in 0..region.num_rectangles() {
        let rect = region.rectangle(index);
        cr.rectangle(
            rect.x().into(),
            rect.y().into(),
            rect.width().into(),
            rect.height().into(),
        );
    }
    cr.clip();
}

/// How many pixels of a row, counted from the top of a rounded corner, the curve cuts into.
fn corner_inset(radius: i32, row: i32) -> i32 {
    let (radius, rise) = (f64::from(radius), f64::from(radius - row));
    (radius - (radius * radius - rise * rise).sqrt()).ceil() as i32
}

#[cfg(test)]
mod tests {
    use super::{blend, corner_inset, paint};

    #[test]
    fn corner_pixels_stay_inside_the_curve() {
        let radius = 15;
        for row in 0..radius {
            let inset = corner_inset(radius, row);
            let from_center = |x: i32| f64::from(radius - x).hypot(f64::from(radius - row));
            assert!(from_center(inset) <= f64::from(radius));
            assert!(from_center(inset - 1) > f64::from(radius));
        }
    }

    #[test]
    fn corner_paint_blends_toward_the_hover_and_from_clear() {
        let red = paint(Some([255, 0, 0]));
        assert_eq!(red, [1.0, 0.0, 0.0, 1.0]);
        assert_eq!(
            blend(paint(Some([0, 0, 255])), red, 0.5),
            [0.5, 0.0, 0.5, 1.0]
        );
        assert_eq!(blend(paint(None), red, 0.5), [0.5, 0.0, 0.0, 0.5]);
        assert_eq!(blend(red, paint(None), 1.0), [0.0; 4]);
    }
}
