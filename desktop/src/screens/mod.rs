//! The window: sidebar, the screen that is chosen, and the open question.

mod connections;
mod dialogs;
mod run;
mod runs;
mod settings;

use factory_ui::{
    Button, ButtonKind, EmptyState, ErrorNote, IconName, PageHeader, ScrollArea, Sidebar, Spinner,
    h_flex,
    theme::{self},
    tokens::{self, Type as _},
    v_flex,
};
use gpui::{
    AnyElement, ClickEvent, Context, Entity, IntoElement, ParentElement as _, Render, Styled as _,
    Window, div,
};

use crate::app::{App, Link, Screen};

/// A button handler that does `act` to the app.
fn on(
    app: &Entity<App>,
    act: impl Fn(&mut App, &mut Window, &mut Context<App>) + 'static,
) -> impl Fn(&ClickEvent, &mut Window, &mut gpui::App) + 'static {
    let app = app.clone();
    move |_, window, cx| app.update(cx, |app, cx| act(app, window, cx))
}

/// A header above a scrolling column.
fn page(id: impl Into<gpui::ElementId>, header: PageHeader, body: Vec<AnyElement>) -> AnyElement {
    v_flex()
        .size_full()
        .child(header)
        .child(ScrollArea::new(id).children(body))
        .into_any_element()
}

/// Why something could not be loaded, and the way to ask again.
fn failed(app: &Entity<App>, why: &str) -> AnyElement {
    let again = Button::new("try-again", "Try again").on_click(on(app, |app, _, cx| {
        app.refresh(cx);
        cx.notify();
    }));
    ErrorNote::new(why.to_owned())
        .action(again)
        .into_any_element()
}

/// A header above one thing in the middle.
fn whole(header: PageHeader, body: impl IntoElement) -> AnyElement {
    v_flex()
        .size_full()
        .child(header)
        .child(div().flex_1().min_h_0().child(body))
        .into_any_element()
}

fn loading(header: PageHeader, what: &'static str) -> AnyElement {
    whole(
        header,
        h_flex()
            .size_full()
            .justify_center()
            .gap(tokens::space::S)
            .child(Spinner::new())
            .child(what),
    )
}

impl App {
    /// What a screen that needs the service shows while there is none.
    fn without_service(&self, title: &'static str, cx: &mut Context<Self>) -> Option<AnyElement> {
        let header = PageHeader::new(title);
        match &self.link {
            Link::Up(_) => None,
            Link::Starting => Some(loading(header, "Starting the service")),
            Link::Missing(missing) => Some(whole(
                header,
                EmptyState::new(
                    IconName::Alert,
                    "The factory is not set up",
                    missing.join("\n"),
                ),
            )),
            Link::Down(why) => {
                let again = Button::new("start-again", "Start again")
                    .kind(ButtonKind::Primary)
                    .on_click(on(&cx.entity(), |app, _, cx| app.start(cx)));
                Some(page(
                    "stopped",
                    header,
                    vec![
                        ErrorNote::new("The service is not running.")
                            .action(again)
                            .into_any_element(),
                        factory_ui::CodeBlock::new("why", why.clone()).into_any_element(),
                    ],
                ))
            }
        }
    }
}

impl Render for App {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.show_choice(window, cx);
        let c = theme::colors(cx);
        let me = cx.entity();
        let entry = |screen: Screen| {
            let me = me.clone();
            move |_: &mut Window, cx: &mut gpui::App| {
                let screen = screen.clone();
                me.update(cx, |app, cx| app.go(screen, cx))
            }
        };
        let sidebar = Sidebar::new()
            .entry(
                "nav-runs",
                "Runs",
                IconName::Runs,
                matches!(self.screen, Screen::Runs | Screen::Run(_)),
                entry(Screen::Runs),
            )
            .entry(
                "nav-connections",
                "Connections",
                IconName::Plug,
                self.screen == Screen::Connections,
                entry(Screen::Connections),
            )
            .entry(
                "nav-settings",
                "Settings",
                IconName::Settings,
                matches!(self.screen, Screen::Settings | Screen::Licences),
                entry(Screen::Settings),
            );
        let body = match self.screen.clone() {
            Screen::Runs => self.runs(cx),
            Screen::Run(id) => self.run(&id, cx),
            Screen::Connections => self.connections_screen(cx),
            Screen::Settings => self.settings(cx),
            Screen::Licences => self.licences(cx),
        };
        h_flex()
            .size_full()
            .items_start()
            .bg(c.canvas)
            .text_color(c.foreground)
            .font_family(tokens::FONT_UI)
            .body()
            .child(sidebar)
            .child(div().flex_1().h_full().min_w_0().child(body))
            .children(self.dialog(cx))
    }
}
