use std::rc::Rc;

use gpui::{
    App, ElementId, Entity, Focusable as _, InteractiveElement as _, IntoElement, MouseButton,
    ParentElement, RenderOnce, SharedString, Styled, Window, div, prelude::FluentBuilder as _,
};
use gpui_base::{
    InputBase, SwitchThumb, SwitchTrack, h_flex,
    input::{Input, InputState, Textarea, TextareaState},
    v_flex,
};

use crate::{theme, tokens, tokens::Type as _};

/// A label over a field. The edge turns to the ring colour while typing.
fn labelled(label: SharedString, field: impl IntoElement) -> impl IntoElement {
    v_flex()
        .flex_none()
        .w_full()
        .gap(tokens::space::XS)
        .child(
            div()
                .small()
                .font_weight(gpui::FontWeight::MEDIUM)
                .child(label),
        )
        .child(field)
}

fn frame(id: ElementId, focused: bool, cx: &App) -> InputBase {
    let c = theme::colors(cx);
    InputBase::new(id)
        .w_full()
        .px(tokens::space::S)
        .rounded(tokens::radius::M)
        .border_1()
        .when(focused, |f| f.border_2())
        .border_color(if focused { c.ring } else { c.input })
        .bg(c.surface)
        .text_color(c.foreground)
        .body()
}

/// One line of text.
#[derive(IntoElement)]
pub struct TextInput {
    label: SharedString,
    state: Entity<InputState>,
}

impl TextInput {
    pub fn new(label: impl Into<SharedString>, state: &Entity<InputState>) -> Self {
        Self {
            label: label.into(),
            state: state.clone(),
        }
    }
}

impl RenderOnce for TextInput {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let focused = self.state.read(cx).focus_handle(cx).is_focused(window);
        let state = self.state.clone();
        labelled(
            self.label,
            frame(("input", self.state.entity_id()).into(), focused, cx)
                .h(tokens::control::L)
                .on_mouse_down(MouseButton::Left, move |_, window, cx| {
                    state.update(cx, |state, cx| state.focus(window, cx))
                })
                .child(Input::new(&self.state)),
        )
    }
}

/// Several lines of text.
#[derive(IntoElement)]
pub struct TextArea {
    label: SharedString,
    state: Entity<TextareaState>,
}

impl TextArea {
    pub fn new(label: impl Into<SharedString>, state: &Entity<TextareaState>) -> Self {
        Self {
            label: label.into(),
            state: state.clone(),
        }
    }
}

impl RenderOnce for TextArea {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let focused = self.state.read(cx).focus_handle(cx).is_focused(window);
        let state = self.state.clone();
        labelled(
            self.label,
            frame(("textarea", self.state.entity_id()).into(), focused, cx)
                .h(tokens::layout::TEXT_AREA)
                .py(tokens::space::S)
                .overflow_hidden()
                .on_mouse_down(MouseButton::Left, move |_, window, cx| {
                    state.update(cx, |state, cx| state.focus(window, cx))
                })
                .child(div().size_full().child(Textarea::new(&self.state))),
        )
    }
}

type Toggle = Rc<dyn Fn(bool, &mut Window, &mut App)>;
type Select = Rc<dyn Fn(usize, &mut Window, &mut App)>;

/// An on/off choice with its label.
#[derive(IntoElement)]
pub struct Switch {
    id: ElementId,
    label: SharedString,
    on: bool,
    on_change: Toggle,
}

impl Switch {
    pub fn new(
        id: impl Into<ElementId>,
        label: impl Into<SharedString>,
        on: bool,
        on_change: impl Fn(bool, &mut Window, &mut App) + 'static,
    ) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            on,
            on_change: Rc::new(on_change),
        }
    }
}

impl RenderOnce for Switch {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        let (on, on_change) = (self.on, self.on_change);
        let track_id: ElementId = (self.id.clone(), "track").into();
        h_flex()
            .gap(tokens::space::S)
            .body()
            .child(
                gpui_base::Switch::new(self.id)
                    .checked(on)
                    .accessibility_label(self.label.clone())
                    .flex_none()
                    .rounded_full()
                    .border_2()
                    .border_color(gpui::transparent_black())
                    .cursor_pointer()
                    .focus_visible(|s| s.border_color(c.ring))
                    .on_change(move |next, _, window, cx| on_change(next, window, cx))
                    .child(
                        SwitchTrack::new(track_id)
                            .checked(on)
                            .flex()
                            .items_center()
                            .w(tokens::control::L)
                            .h(tokens::icon::M + tokens::space::XS)
                            .px(tokens::space::XXS)
                            .rounded_full()
                            .bg(if on { c.accent } else { c.input })
                            .when(on, |s| s.justify_end())
                            .child(
                                SwitchThumb::new(on)
                                    .size(tokens::icon::M)
                                    .rounded_full()
                                    .bg(if on { c.accent_foreground } else { c.surface }),
                            ),
                    ),
            )
            .child(self.label)
    }
}

/// A row of views of one thing.
#[derive(IntoElement)]
pub struct Tabs {
    id: ElementId,
    labels: Vec<SharedString>,
    selected: usize,
    on_select: Select,
}

impl Tabs {
    pub fn new(
        id: impl Into<ElementId>,
        labels: impl IntoIterator<Item = impl Into<SharedString>>,
        selected: usize,
        on_select: impl Fn(usize, &mut Window, &mut App) + 'static,
    ) -> Self {
        Self {
            id: id.into(),
            labels: labels.into_iter().map(Into::into).collect(),
            selected,
            on_select: Rc::new(on_select),
        }
    }
}

impl RenderOnce for Tabs {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        let (selected, on_select) = (self.selected, self.on_select);
        gpui_base::Tabs::new(self.id)
            .flex()
            .flex_none()
            .w_full()
            .gap(tokens::space::XS)
            .border_b_1()
            .border_color(c.border)
            .children(self.labels.into_iter().enumerate().map(move |(i, label)| {
                let on_select = on_select.clone();
                let current = i == selected;
                gpui_base::Tab::new(i)
                    .selected(current)
                    .on_click(move |_, window, cx| on_select(i, window, cx))
                    .flex()
                    .items_center()
                    .px(tokens::space::M)
                    .h(tokens::control::L)
                    .border_2()
                    .border_color(gpui::transparent_black())
                    .rounded_t(tokens::radius::M)
                    .body()
                    .cursor_pointer()
                    .text_color(if current { c.foreground } else { c.muted })
                    .hover(|s| s.bg(c.hover))
                    .focus_visible(|s| s.border_color(c.ring))
                    .child(
                        v_flex()
                            .h_full()
                            .justify_between()
                            .child(div())
                            .child(
                                div()
                                    .when(current, |d| d.font_weight(gpui::FontWeight::SEMIBOLD))
                                    .child(label),
                            )
                            // The selected tab has a bar under it, not only a colour.
                            .child(
                                div()
                                    .h(tokens::space::XXS)
                                    .w_full()
                                    .when(current, |d| d.bg(c.accent)),
                            ),
                    )
            }))
    }
}
