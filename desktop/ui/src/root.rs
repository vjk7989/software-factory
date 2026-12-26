//! The root of every window.

use gpui::{
    AnyView, App, AppContext as _, ClipboardItem, Context, Entity, FocusHandle,
    InteractiveElement as _, IntoElement, ParentElement as _, Render, Styled as _, Window, div,
};
use gpui_base::{Root, TextSelection, input::Copy};

use crate::tokens::plain_glyphs;

/// Keys reach the window's shortcuts, Tab among them, only through a focused
/// element. This one holds the focus when no control does.
struct Keyboard {
    focus: FocusHandle,
    view: AnyView,
}

impl Render for Keyboard {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let mut root = div();
        root.style().text.font_features = Some(plain_glyphs());
        root.size_full()
            .track_focus(&self.focus)
            // Before the kit's own, which trims: copied code keeps its
            // indentation.
            .on_action(|_: &Copy, window, cx| {
                let text = TextSelection::selected_text(window, cx);
                if text.is_empty() {
                    cx.propagate();
                } else {
                    cx.write_to_clipboard(ClipboardItem::new_string(text));
                }
            })
            .child(self.view.clone())
    }
}

/// Wraps a window's view; the window's opening function returns the result.
pub fn window_root(view: impl Into<AnyView>, window: &mut Window, cx: &mut App) -> Entity<Root> {
    let view = view.into();
    let keyboard = cx.new(|cx| {
        let focus = cx.focus_handle();
        window.focus(&focus, cx);
        // The focused control can leave the screen.
        cx.on_focus_lost(window, |this: &mut Keyboard, window, cx| {
            window.focus(&this.focus, cx)
        })
        .detach();
        Keyboard { focus, view }
    });
    cx.new(|cx| Root::new(keyboard, window, cx))
}
