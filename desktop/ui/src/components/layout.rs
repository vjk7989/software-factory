use gpui::{
    AnyElement, App, ElementId, Hsla, InteractiveElement as _, IntoElement, ParentElement,
    RenderOnce, ScrollHandle, SharedString, StatefulInteractiveElement as _, Styled, Window, div,
    prelude::FluentBuilder as _, svg,
};
use gpui_base::{Scrollbar, h_flex, v_flex};

use crate::{IconName, brand, theme, tokens, tokens::Type as _};

#[derive(IntoElement)]
pub struct Icon {
    name: IconName,
    color: Option<Hsla>,
    large: bool,
}

impl Icon {
    pub fn new(name: IconName) -> Self {
        Self {
            name,
            color: None,
            large: false,
        }
    }

    pub fn color(mut self, color: Hsla) -> Self {
        self.color = Some(color);
        self
    }

    pub fn large(mut self) -> Self {
        self.large = true;
        self
    }
}

impl RenderOnce for Icon {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        svg()
            .path(self.name.path())
            .flex_none()
            .size(if self.large {
                tokens::icon::L
            } else {
                tokens::icon::M
            })
            .text_color(self.color.unwrap_or(theme::colors(cx).foreground))
    }
}

/// The mark and the product's short name.
#[derive(IntoElement, Default)]
pub struct Logo;

impl RenderOnce for Logo {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        h_flex()
            .gap(tokens::space::S)
            .child(
                svg()
                    .path(brand::LOGO)
                    .size(tokens::control::S)
                    .text_color(c.foreground),
            )
            .child(div().heading().child(brand::SHORT_NAME))
    }
}

/// The left column: the logo above its entries.
#[derive(IntoElement, Default)]
pub struct Sidebar {
    entries: Vec<AnyElement>,
}

impl Sidebar {
    pub fn new() -> Self {
        Self::default()
    }

    /// An entry; `current` marks where the person is.
    pub fn entry(
        mut self,
        id: impl Into<ElementId>,
        label: impl Into<SharedString>,
        icon: IconName,
        current: bool,
        on_click: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        self.entries.push(
            SidebarEntry {
                id: id.into(),
                label: label.into(),
                icon,
                current,
                on_click: Box::new(on_click),
            }
            .into_any_element(),
        );
        self
    }
}

impl RenderOnce for Sidebar {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        v_flex()
            .flex_none()
            .w(tokens::layout::SIDEBAR)
            .h_full()
            .p(tokens::space::M)
            .gap(tokens::space::XS)
            .bg(c.chrome)
            .border_r_1()
            .border_color(c.border)
            .child(div().px(tokens::space::S).pb(tokens::space::M).child(Logo))
            .children(self.entries)
    }
}

type Click = Box<dyn Fn(&mut Window, &mut App)>;

#[derive(IntoElement)]
struct SidebarEntry {
    id: ElementId,
    label: SharedString,
    icon: IconName,
    current: bool,
    on_click: Click,
}

impl RenderOnce for SidebarEntry {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        let on_click = self.on_click;
        gpui_base::Button::new(self.id)
            .selected(self.current)
            .on_click(move |_, window, cx| on_click(window, cx))
            .flex()
            .justify_start()
            .gap(tokens::space::S)
            .px(tokens::space::S)
            .h(tokens::control::L)
            .rounded(tokens::radius::M)
            .border_2()
            .border_color(gpui::transparent_black())
            .body()
            .cursor_pointer()
            .hover(|s| s.bg(c.hover))
            .when(self.current, |s| {
                s.bg(c.selected).font_weight(gpui::FontWeight::SEMIBOLD)
            })
            .focus_visible(|s| s.border_color(c.ring))
            .child(Icon::new(self.icon).color(if self.current { c.foreground } else { c.muted }))
            .child(self.label)
    }
}

/// A screen's title, a line under it, and its actions.
#[derive(IntoElement)]
pub struct PageHeader {
    title: SharedString,
    note: Option<SharedString>,
    back: Option<AnyElement>,
    actions: Vec<AnyElement>,
}

impl PageHeader {
    pub fn new(title: impl Into<SharedString>) -> Self {
        Self {
            title: crate::visible_line(&title.into()),
            note: None,
            back: None,
            actions: Vec::new(),
        }
    }

    pub fn note(mut self, note: impl Into<SharedString>) -> Self {
        self.note = Some(crate::visible(&note.into()));
        self
    }

    pub fn back(mut self, back: impl IntoElement) -> Self {
        self.back = Some(back.into_any_element());
        self
    }

    pub fn action(mut self, action: impl IntoElement) -> Self {
        self.actions.push(action.into_any_element());
        self
    }
}

impl RenderOnce for PageHeader {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        h_flex()
            .flex_none()
            .w_full()
            .items_start()
            .gap(tokens::space::M)
            .px(tokens::space::XL)
            .py(tokens::space::L)
            .border_b_1()
            .border_color(c.border)
            .children(self.back)
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .gap(tokens::space::XXS)
                    .child(div().title().child(self.title))
                    .when_some(self.note, |this, note| {
                        this.child(div().small().text_color(c.muted).child(note))
                    }),
            )
            .child(
                h_flex()
                    .flex_none()
                    .gap(tokens::space::S)
                    .children(self.actions),
            )
    }
}

/// Fills the space it is given and scrolls what does not fit.
#[derive(IntoElement)]
pub struct ScrollArea {
    id: ElementId,
    children: Vec<AnyElement>,
}

impl ScrollArea {
    pub fn new(id: impl Into<ElementId>) -> Self {
        Self {
            id: id.into(),
            children: Vec::new(),
        }
    }
}

impl ParentElement for ScrollArea {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for ScrollArea {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let handle = window
            .use_keyed_state(self.id.clone(), cx, |_, _| ScrollHandle::new())
            .read(cx)
            .clone();
        div()
            .relative()
            .flex_1()
            .min_h_0()
            .w_full()
            .child(
                v_flex()
                    .id(self.id)
                    .size_full()
                    .overflow_y_scroll()
                    .track_scroll(&handle)
                    .p(tokens::space::XL)
                    .gap(tokens::space::L)
                    .children(self.children),
            )
            .child(Scrollbar::vertical(&handle))
    }
}
