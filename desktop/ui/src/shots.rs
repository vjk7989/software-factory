//! Screenshots drawn by the app itself, so they work with the screen locked.

use std::{path::PathBuf, time::Duration};

use gpui::{App, Keystroke, Window};

/// Once the window has settled: presses Tab `presses` times, saves what the
/// window draws to `path` and quits. The title bar is the system's and is not
/// in the picture. Only macOS can do this so far.
pub fn save_and_quit(path: PathBuf, presses: usize, window: &mut Window, cx: &mut App) {
    window
        .spawn(cx, async move |cx| {
            cx.background_executor().timer(Duration::from_secs(1)).await;
            let _ = cx.update(|window, cx| {
                window.draw(cx).clear(cx);
                for _ in 0..presses {
                    let tab = Keystroke::parse("tab").expect("a key name");
                    window.dispatch_keystroke(tab, cx);
                    window.draw(cx).clear(cx);
                }
                take(&path, window, cx);
                cx.quit();
            });
        })
        .detach();
}

/// Saves what the window draws now to `path`.
pub fn take(path: &std::path::Path, window: &mut Window, cx: &mut App) {
    // Twice: focus and scroll settle a frame after they are set.
    window.refresh();
    window.draw(cx).clear(cx);
    window.refresh();
    window.draw(cx).clear(cx);
    save(path, window);
}

#[cfg(target_os = "macos")]
fn save(path: &std::path::Path, window: &mut Window) {
    match window.render_to_image() {
        Ok(picture) => {
            if let Err(error) = picture.save(path) {
                eprintln!("{}: {error}", path.display());
            }
        }
        Err(error) => eprintln!("cannot draw the window: {error}"),
    }
}

#[cfg(not(target_os = "macos"))]
fn save(_: &std::path::Path, _: &mut Window) {
    eprintln!("screenshots are only drawn on macOS so far");
}
