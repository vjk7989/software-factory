use std::rc::Rc;

use gpui::{
    Animation, AnimationExt as _, AnyElement, App, ElementId, FocusHandle, Hsla,
    InteractiveElement as _, IntoElement, ParentElement, RenderOnce, SharedString, Styled,
    Transformation, Window, div, percentage, prelude::FluentBuilder as _, svg,
};
use gpui_base::{DialogBackdrop, DialogPopup, DialogTitle, h_flex, v_flex};

use crate::{Button, Icon, IconName, theme, tokens, tokens::Type as _};

/// The key context that makes Escape close a dialog.
pub(crate) const DIALOG: &str = "FactoryDialog";

/// Turns while something is under way; still when the system asks for less
/// motion.
#[derive(IntoElement, Default)]
pub struct Spinner {
    color: Option<Hsla>,
}

impl Spinner {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn color(mut self, color: Hsla) -> Self {
        self.color = Some(color);
        self
    }
}

impl RenderOnce for Spinner {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let icon = svg()
            .path(IconName::Spinner.path())
            .flex_none()
            .size(tokens::icon::S)
            .text_color(self.color.unwrap_or(theme::colors(cx).muted));
        if cx.reduce_motion() {
            return icon.into_any_element();
        }
        icon.with_animation(
            "spin",
            Animation::new(tokens::SPIN).repeat(),
            |icon, turn| icon.with_transformation(Transformation::rotate(percentage(turn))),
        )
        .into_any_element()
    }
}

/// What a screen shows when there is nothing to list.
#[derive(IntoElement)]
pub struct EmptyState {
    icon: IconName,
    title: SharedString,
    note: SharedString,
    action: Option<AnyElement>,
}

impl EmptyState {
    pub fn new(
        icon: IconName,
        title: impl Into<SharedString>,
        note: impl Into<SharedString>,
    ) -> Self {
        Self {
            icon,
            title: title.into(),
            note: note.into(),
            action: None,
        }
    }

    pub fn action(mut self, action: impl IntoElement) -> Self {
        self.action = Some(action.into_any_element());
        self
    }
}

impl RenderOnce for EmptyState {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        v_flex()
            .size_full()
            .items_center()
            .justify_center()
            .gap(tokens::space::S)
            .p(tokens::space::XXL)
            .child(Icon::new(self.icon).large().color(c.muted))
            .child(div().heading().child(self.title))
            .child(div().body().text_color(c.muted).child(self.note))
            .when_some(self.action, |this, action| {
                this.child(div().pt(tokens::space::S).child(action))
            })
    }
}

/// Something went wrong: what, and if possible what to press.
#[derive(IntoElement)]
pub struct ErrorNote {
    text: SharedString,
    action: Option<AnyElement>,
}

impl ErrorNote {
    pub fn new(text: impl Into<SharedString>) -> Self {
        Self {
            text: crate::visible(&text.into()),
            action: None,
        }
    }

    pub fn action(mut self, action: impl IntoElement) -> Self {
        self.action = Some(action.into_any_element());
        self
    }
}

impl RenderOnce for ErrorNote {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        h_flex()
            .flex_none()
            .w_full()
            .gap(tokens::space::M)
            .p(tokens::space::M)
            .rounded(tokens::radius::M)
            .border_1()
            .border_color(c.blocked)
            .bg(c.surface)
            .body()
            .child(Icon::new(IconName::Alert).color(c.blocked))
            .child(div().flex_1().min_w_0().child(self.text))
            .children(self.action)
    }
}

type Close = Rc<dyn Fn(&mut Window, &mut App)>;

/// A box over a dimmed window. Escape, the close button and a click outside
/// all call `on_close`; Enter presses whatever button has focus.
#[derive(IntoElement)]
pub struct Dialog {
    id: ElementId,
    title: SharedString,
    open: bool,
    body: Vec<AnyElement>,
    actions: Vec<AnyElement>,
    first_focus: Option<FocusHandle>,
    on_close: Close,
}

impl Dialog {
    pub fn new(
        id: impl Into<ElementId>,
        title: impl Into<SharedString>,
        open: bool,
        on_close: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        Self {
            id: id.into(),
            title: title.into(),
            open,
            body: Vec::new(),
            actions: Vec::new(),
            first_focus: None,
            on_close: Rc::new(on_close),
        }
    }

    /// What has the keyboard when the dialog opens; the dialog itself if unset.
    pub fn first_focus(mut self, handle: FocusHandle) -> Self {
        self.first_focus = Some(handle);
        self
    }

    pub fn action(mut self, action: impl IntoElement) -> Self {
        self.actions.push(action.into_any_element());
        self
    }
}

impl ParentElement for Dialog {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.body.extend(elements);
    }
}

impl RenderOnce for Dialog {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        let state = window.use_keyed_state(self.id.clone(), cx, |_, cx| (cx.focus_handle(), false));
        let (focus, was_open) = state.read(cx).clone();
        if was_open != self.open {
            state.update(cx, |state, _| state.1 = self.open);
            if self.open {
                let first = self.first_focus.unwrap_or_else(|| focus.clone());
                window.defer(cx, move |window, cx| first.focus(window, cx));
            }
        }

        let close = self.on_close.clone();
        gpui_base::Dialog::new(cx)
            .open(self.open)
            .focus_handle(focus)
            // Its built-in keys would take Enter away from the focused button.
            .close_on_escape(false)
            .on_open_change(move |open, _, window, cx| {
                if !open {
                    close(window, cx);
                }
            })
            .backdrop(
                DialogBackdrop::new()
                    .absolute()
                    .inset_0()
                    .bg(gpui::black().opacity(0.55)),
            )
            .popup(
                DialogPopup::new().child(
                    v_flex()
                        .id(self.id)
                        .key_context(DIALOG)
                        .occlude()
                        .w(tokens::layout::DIALOG)
                        .gap(tokens::space::L)
                        .p(tokens::space::XL)
                        .rounded(tokens::radius::L)
                        .border_1()
                        .border_color(c.border)
                        .bg(c.popover)
                        .text_color(c.foreground)
                        .shadow_lg()
                        .child(
                            h_flex()
                                .justify_between()
                                .gap(tokens::space::M)
                                .child(DialogTitle::new().heading().child(self.title))
                                .child(
                                    Button::icon_only("dialog-x", IconName::Close, "Close")
                                        .on_click({
                                            let close = self.on_close.clone();
                                            move |_, window, cx| close(window, cx)
                                        }),
                                ),
                        )
                        .children(self.body)
                        .when(!self.actions.is_empty(), |this| {
                            this.child(
                                h_flex()
                                    .justify_end()
                                    .gap(tokens::space::S)
                                    .children(self.actions),
                            )
                        }),
                ),
            )
    }
}
