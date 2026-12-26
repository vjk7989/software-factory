use std::rc::Rc;

use gpui::{
    App, ClickEvent, ElementId, InteractiveElement, IntoElement, ParentElement, RenderOnce,
    SharedString, Styled, Window, prelude::FluentBuilder as _, transparent_black,
};

use crate::{Icon, IconName, Spinner, theme, tokens, tokens::Type as _};

#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum ButtonKind {
    /// The one action a screen is for.
    Primary,
    #[default]
    Plain,
    /// No edge until hovered.
    Quiet,
    Danger,
}

#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum ControlSize {
    Small,
    #[default]
    Medium,
    Large,
}

type Handler = Rc<dyn Fn(&ClickEvent, &mut Window, &mut App)>;

/// A button with words, an icon, or both. Without words it needs `name`.
#[derive(IntoElement)]
pub struct Button {
    id: ElementId,
    label: Option<SharedString>,
    name: Option<SharedString>,
    icon: Option<IconName>,
    kind: ButtonKind,
    size: ControlSize,
    busy: bool,
    disabled: bool,
    on_click: Option<Handler>,
}

impl Button {
    pub fn new(id: impl Into<ElementId>, label: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            label: Some(label.into()),
            name: None,
            icon: None,
            kind: ButtonKind::default(),
            size: ControlSize::default(),
            busy: false,
            disabled: false,
            on_click: None,
        }
    }

    /// An icon alone. `name` is what a screen reader hears.
    pub fn icon_only(
        id: impl Into<ElementId>,
        icon: IconName,
        name: impl Into<SharedString>,
    ) -> Self {
        let mut button = Self::new(id, "");
        button.label = None;
        button.name = Some(name.into());
        button.icon = Some(icon);
        button.kind = ButtonKind::Quiet;
        button
    }

    pub fn icon(mut self, icon: IconName) -> Self {
        self.icon = Some(icon);
        self
    }

    pub fn kind(mut self, kind: ButtonKind) -> Self {
        self.kind = kind;
        self
    }

    pub fn size(mut self, size: ControlSize) -> Self {
        self.size = size;
        self
    }

    /// Shows a spinner and ignores clicks.
    pub fn busy(mut self, busy: bool) -> Self {
        self.busy = busy;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_click(
        mut self,
        handler: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.on_click = Some(Rc::new(handler));
        self
    }
}

impl RenderOnce for Button {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let c = theme::colors(cx);
        let off = self.disabled || self.busy;
        let (fill, text, hover) = match self.kind {
            ButtonKind::Primary => (c.accent, c.accent_foreground, c.accent.opacity(0.85)),
            ButtonKind::Plain => (c.raised, c.foreground, c.selected),
            ButtonKind::Quiet => (transparent_black(), c.foreground, c.hover),
            ButtonKind::Danger => (c.raised, c.blocked, c.selected),
        };
        // A ring in the button's own colour would not show on the button.
        let ring = if self.kind == ButtonKind::Primary {
            c.foreground
        } else {
            c.ring
        };
        let height = match self.size {
            ControlSize::Small => tokens::control::S,
            ControlSize::Medium => tokens::control::M,
            ControlSize::Large => tokens::control::L,
        };

        gpui_base::Button::new(self.id)
            .disabled(off)
            .when_some(self.name, |b, name| b.accessibility_label(name))
            .when_some(self.on_click, |b, handler| {
                b.on_click(move |event, window, cx| handler(event, window, cx))
            })
            .flex_none()
            .h(height)
            .when(self.label.is_none(), |b| b.w(height))
            .when(self.label.is_some(), |b| b.px(tokens::space::M))
            .gap(tokens::space::S)
            .rounded(tokens::radius::M)
            // The edge shows only as the focus ring.
            .border_2()
            .border_color(transparent_black())
            .bg(fill)
            .text_color(text)
            .body()
            .font_weight(gpui::FontWeight::MEDIUM)
            .when(off, |b| b.opacity(0.5))
            .when(!off, |b| b.cursor_pointer().hover(|s| s.bg(hover)))
            .focus_visible(|s| s.border_color(ring))
            .when(self.busy, |b| b.child(Spinner::new().color(text)))
            .when_some(self.icon.filter(|_| !self.busy), |b, icon| {
                b.child(Icon::new(icon).color(text))
            })
            .when_some(self.label, |b, label| b.child(label))
    }
}
