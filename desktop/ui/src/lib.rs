//! The design system: brand, themes, sizes and components. It knows nothing
//! about runs or the service.

mod assets;
pub mod brand;
mod components;
mod root;
#[cfg(feature = "shots")]
pub mod shots;
mod text;
pub mod theme;
pub mod tokens;

pub use assets::{Assets, IconName};
pub use components::*;
pub use gpui_base::TextSelection;
pub use gpui_base::input::{InputEvent, InputState, TextareaState};
pub use gpui_base::{h_flex, v_flex};
pub use text::{right_to_left, visible, visible_line};

use gpui::{App, KeyBinding};

/// Call once before opening a window.
pub fn init(cx: &mut App) {
    gpui_base::init(cx);
    assets::load_fonts(cx);
    cx.bind_keys([KeyBinding::new(
        "escape",
        gpui_base::actions::Cancel,
        Some(components::DIALOG),
    )]);
    theme::activate(&theme::Library::shipped().all()[0], cx);
}

/// Every window's first view is wrapped in this: it is what Tab moves focus within.
pub use gpui_base::Root;
pub use root::window_root;
