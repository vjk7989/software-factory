use std::rc::Rc;

use gpui::{
    AnyElement, App, ElementId, InteractiveElement as _, IntoElement, ParentElement, RenderOnce,
    SharedString, Styled, Window, div, prelude::FluentBuilder as _,
};
use gpui_base::{h_flex, v_flex};

use crate::{Icon, IconName, Spinner, theme, tokens, tokens::Type as _, visible, visible_line};

/// A short label in a pill.
#[derive(IntoElement)]
pub struct Badge {
    text: SharedString,
}

impl Badge {
    pub fn new(text: impl Into<SharedString>) -> Self {
        Self {
            text: visible(&text.into()),
        }
    }
}

impl RenderOnce for Badge {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        div()
            .flex_none()
            .px(tokens::space::S)
            .py(tokens::space::XXS)
            .rounded(tokens::radius::S)
            .border_1()
            .border_color(c.border)
            .bg(c.raised)
            .caption()
            .child(self.text)
    }
}

/// What a state means to the person looking.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Working,
    NeedsPerson,
    WaitingApproval,
    Done,
    Idle,
    Cancelled,
}

/// An icon in the state's colour with the state's word: never colour alone.
#[derive(IntoElement)]
pub struct StatusBadge {
    status: Status,
    word: SharedString,
}

impl StatusBadge {
    pub fn new(status: Status, word: impl Into<SharedString>) -> Self {
        Self {
            status,
            word: word.into(),
        }
    }
}

impl RenderOnce for StatusBadge {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        let (color, icon) = match self.status {
            Status::Working => (c.working, None),
            Status::NeedsPerson => (c.blocked, Some(IconName::Alert)),
            Status::WaitingApproval => (c.accent, Some(IconName::Approve)),
            Status::Done => (c.done, Some(IconName::Check)),
            Status::Idle => (c.idle, Some(IconName::Clock)),
            Status::Cancelled => (c.idle, Some(IconName::Cancelled)),
        };
        h_flex()
            .flex_none()
            .gap(tokens::space::XS)
            .px(tokens::space::S)
            .py(tokens::space::XXS)
            .rounded(tokens::radius::L)
            .border_1()
            .border_color(color)
            .small()
            .child(match icon {
                Some(icon) => Icon::new(icon).color(color).into_any_element(),
                None => Spinner::new().color(color).into_any_element(),
            })
            .child(self.word)
    }
}

/// A bordered block with an optional heading.
#[derive(IntoElement, Default)]
pub struct Card {
    title: Option<SharedString>,
    children: Vec<AnyElement>,
}

impl Card {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn title(mut self, title: impl Into<SharedString>) -> Self {
        self.title = Some(title.into());
        self
    }
}

impl ParentElement for Card {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Card {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        v_flex()
            .flex_none()
            .w_full()
            .gap(tokens::space::M)
            .p(tokens::space::L)
            .rounded(tokens::radius::L)
            .border_1()
            .border_color(c.border)
            .bg(c.surface)
            .when_some(self.title, |this, title| {
                this.child(div().heading().child(title))
            })
            .children(self.children)
    }
}

type Press = Rc<dyn Fn(&mut Window, &mut App)>;

/// One line of a list: a title, a smaller line under it, something at the
/// end. The whole row is the button.
#[derive(IntoElement)]
pub struct ListRow {
    id: ElementId,
    title: SharedString,
    note: Option<SharedString>,
    end: Option<AnyElement>,
    selected: bool,
    on_click: Option<Press>,
}

impl ListRow {
    pub fn new(id: impl Into<ElementId>, title: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            title: visible_line(&title.into()),
            note: None,
            end: None,
            selected: false,
            on_click: None,
        }
    }

    pub fn note(mut self, note: impl Into<SharedString>) -> Self {
        self.note = Some(visible(&note.into()));
        self
    }

    pub fn end(mut self, end: impl IntoElement) -> Self {
        self.end = Some(end.into_any_element());
        self
    }

    pub fn selected(mut self, selected: bool) -> Self {
        self.selected = selected;
        self
    }

    pub fn on_click(mut self, handler: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.on_click = Some(Rc::new(handler));
        self
    }
}

impl RenderOnce for ListRow {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        let name = self.title.clone();
        gpui_base::Button::new(self.id)
            .selected(self.selected)
            .accessibility_label(name)
            .when_some(self.on_click, |b, handler| {
                b.on_click(move |_, window, cx| handler(window, cx))
            })
            .flex()
            .flex_none()
            .w_full()
            .justify_between()
            .gap(tokens::space::M)
            .px(tokens::space::M)
            .py(tokens::space::S)
            .rounded(tokens::radius::M)
            .border_2()
            .border_color(gpui::transparent_black())
            .cursor_pointer()
            .hover(|s| s.bg(c.hover))
            .when(self.selected, |b| b.bg(c.selected))
            .focus_visible(|s| s.border_color(c.ring))
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .items_start()
                    .gap(tokens::space::XXS)
                    .line_height(gpui::relative(1.4))
                    .child(div().w_full().truncate().body().child(self.title))
                    .when_some(self.note, |this, note| {
                        this.child(
                            div()
                                .w_full()
                                .truncate()
                                .small()
                                .text_color(c.muted)
                                .child(note),
                        )
                    }),
            )
            .children(self.end)
    }
}

/// A name and its value on one line; the value wraps.
#[derive(IntoElement)]
pub struct KeyValue {
    key: SharedString,
    value: SharedString,
    mono: bool,
}

impl KeyValue {
    pub fn new(key: impl Into<SharedString>, value: impl Into<SharedString>) -> Self {
        Self {
            key: key.into(),
            value: visible(&value.into()),
            mono: false,
        }
    }

    /// For commits, paths and other things compared character by character.
    pub fn mono(mut self) -> Self {
        self.mono = true;
        self
    }
}

impl RenderOnce for KeyValue {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        h_flex()
            .w_full()
            .items_start()
            .gap(tokens::space::M)
            .body()
            .child(
                div()
                    .flex_none()
                    .w(tokens::layout::LABEL)
                    .text_color(theme::colors(cx).muted)
                    .child(self.key),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .when(self.mono, |d| d.mono().small())
                    .child(self.value),
            )
    }
}

/// Said beside text that reads differently from how it is stored.
#[derive(IntoElement)]
pub struct RightToLeftTag;

impl RenderOnce for RightToLeftTag {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        div()
            .flex_none()
            .px(tokens::space::XS)
            .rounded(tokens::radius::S)
            .bg(theme::colors(cx).blocked.opacity(0.35))
            .caption()
            .child("right-to-left")
    }
}
