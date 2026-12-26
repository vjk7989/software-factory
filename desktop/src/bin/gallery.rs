//! Every component in every state, with a theme picker.
//!
//! `gallery [--theme ID] [--page N] [--dialog] [--shot FILE [--tab N]]`: the
//! flags put it in a given state. `--shot` (with `--features shots`) saves the
//! window as a PNG and quits; `--tab` first presses Tab N times.

use factory_ui::{
    Assets, Badge, Button, ButtonKind, Card, CodeBlock, ControlSize, Dialog, DiffView, EmptyState,
    ErrorNote, IconName, InputState, KeyValue, ListRow, PageHeader, ScrollArea, Sidebar, Spinner,
    Status, StatusBadge, Switch, Tabs, TextArea, TextInput, TextareaState, brand, h_flex,
    theme::{self, Library},
    tokens::{self, Type as _},
    v_flex,
};
use gpui::{
    App, AppContext as _, Context, Entity, IntoElement, ParentElement as _, Render, Styled as _,
    TitlebarOptions, Window, WindowBounds, WindowOptions, div, size,
};

const PAGES: [(&str, IconName); 4] = [
    ("Controls", IconName::Settings),
    ("Data", IconName::Runs),
    ("Feedback", IconName::Alert),
    ("Themes", IconName::File),
];

struct Gallery {
    library: Library,
    theme: String,
    page: usize,
    tab: usize,
    switch: bool,
    dialog: bool,
    empty: Entity<InputState>,
    filled: Entity<InputState>,
    long: Entity<TextareaState>,
}

impl Gallery {
    fn choose(&mut self, id: String, cx: &mut Context<Self>) {
        if let Some(theme) = self.library.get(&id) {
            theme::activate(theme, cx);
            self.theme = id;
            cx.notify();
        }
    }

    fn controls(&self, cx: &mut Context<Self>) -> Vec<gpui::AnyElement> {
        let me = cx.entity();
        let kinds = [
            ("Primary", ButtonKind::Primary),
            ("Plain", ButtonKind::Plain),
            ("Quiet", ButtonKind::Quiet),
            ("Danger", ButtonKind::Danger),
        ];
        let buttons = kinds.map(|(name, kind)| {
            h_flex()
                .gap(tokens::space::M)
                .child(Button::new((name, 0usize), name).kind(kind))
                .child(
                    Button::new((name, 1usize), "With icon")
                        .kind(kind)
                        .icon(IconName::Plus),
                )
                .child(Button::new((name, 2usize), "Busy").kind(kind).busy(true))
                .child(
                    Button::new((name, 3usize), "Disabled")
                        .kind(kind)
                        .disabled(true),
                )
        });
        let sizes = h_flex()
            .gap(tokens::space::M)
            .child(Button::new("small", "Small").size(ControlSize::Small))
            .child(Button::new("medium", "Medium"))
            .child(Button::new("large", "Large").size(ControlSize::Large))
            .child(Button::icon_only("icon-back", IconName::Back, "Back"))
            .child(Button::icon_only("icon-close", IconName::Close, "Close"));
        let toggle = me.clone();
        let switches = h_flex()
            .gap(tokens::space::XL)
            .child(Switch::new(
                "switch",
                "Follow the system",
                self.switch,
                move |on, _, cx| {
                    toggle.update(cx, |g, cx| {
                        g.switch = on;
                        cx.notify();
                    })
                },
            ))
            .child(Switch::new("switch-on", "Always on", true, |_, _, _| {}))
            .child(Switch::new("switch-off", "Always off", false, |_, _, _| {}));
        vec![
            Card::new()
                .title("Buttons")
                .children(buttons)
                .child(sizes)
                .into_any_element(),
            Card::new()
                .title("Fields")
                .child(TextInput::new("Title", &self.empty))
                .child(TextInput::new("Filled", &self.filled))
                .child(TextArea::new("Description", &self.long))
                .child(switches)
                .into_any_element(),
        ]
    }

    fn data(&self, cx: &mut Context<Self>) -> Vec<gpui::AnyElement> {
        let tab = cx.entity();
        let states = [
            (Status::Working, "Working"),
            (Status::NeedsPerson, "Needs you"),
            (Status::WaitingApproval, "Waiting for approval"),
            (Status::Done, "Published"),
            (Status::Idle, "Queued"),
            (Status::Cancelled, "Cancelled"),
        ];
        vec![
            Card::new()
                .title("Tabs, code and diff")
                .child(Tabs::new("tabs", ["Summary", "Checks", "Changes"], self.tab, move |i, _, cx| {
                    tab.update(cx, |g, cx| {
                        g.tab = i;
                        cx.notify();
                    })
                }))
                .child(CodeBlock::new("code", "$ npm test\n\u{2714} 128 tests passed (4.2 s)"))
                .child(DiffView::new("diff", 
                    "diff --git a/src/server.ts b/src/server.ts\n--- a/src/server.ts\n+++ b/src/server.ts\n@@ -10,4 +10,5 @@ export function route(req)\n   const url = new URL(req.url, base);\n-  if (url.pathname === '/') return home();\n+  if (url.pathname === '/') return home(req);\n+  if (url.pathname === '/health') return ok();\n\n   return notFound();\n+  // \u{202E} admins only\u{200B}",
                ))
                .into_any_element(),
            Card::new()
                .title("States and badges")
                .child(
                    h_flex()
                        .flex_wrap()
                        .gap(tokens::space::S)
                        .children(states.map(|(s, word)| StatusBadge::new(s, word)))
                        .child(Badge::new("3 files")),
                )
                .into_any_element(),
            Card::new()
                .title("List")
                .child(
                    v_flex()
                        .gap(tokens::space::XXS)
                        .child(
                            ListRow::new("row", "Add a health check endpoint")
                                .note("Updated 3 minutes ago")
                                .end(StatusBadge::new(Status::Working, "Working")),
                        )
                        .child(
                            ListRow::new("row-selected", "A selected row with a title far too long to fit on one line, so it is cut off with an ellipsis at the end")
                                .note("The note under it is cut the same way when there is not enough room for all of it")
                                .selected(true)
                                .end(StatusBadge::new(Status::Done, "Published")),
                        ),
                )
                .into_any_element(),
            Card::new()
                .title("Names and values")
                .child(KeyValue::new("Branch", "factory/add-health-check"))
                .child(KeyValue::new("Commit", "9f2c4e1a7b0d3c5e8f1a2b4c6d8e0f1234567890").mono())
                .child(KeyValue::new(
                    "Reason",
                    "A long value wraps onto further lines instead of being cut off, because a \
                     person has to be able to read all of it before deciding anything.",
                ))
                .into_any_element(),
        ]
    }

    fn feedback(&self, cx: &mut Context<Self>) -> Vec<gpui::AnyElement> {
        let me = cx.entity();
        vec![
            ErrorNote::new("The service stopped: it exited with code 1.")
                .action(Button::new("restart", "Start again"))
                .into_any_element(),
            Card::new()
                .title("Working")
                .child(
                    h_flex()
                        .gap(tokens::space::S)
                        .body()
                        .child(Spinner::new())
                        .child("Loading runs"),
                )
                .into_any_element(),
            Card::new()
                .title("Nothing to show")
                .child(
                    EmptyState::new(
                        IconName::Runs,
                        "No runs yet",
                        "Ask for a change to start one.",
                    )
                    .action(Button::new("first", "New request").kind(ButtonKind::Primary)),
                )
                .into_any_element(),
            Card::new()
                .title("Dialog")
                .child(h_flex().child(Button::new("open", "Open dialog").on_click(
                    move |_, _, cx| {
                        me.update(cx, |g, cx| {
                            g.dialog = true;
                            cx.notify();
                        })
                    },
                )))
                .into_any_element(),
        ]
    }

    fn themes(&self, cx: &mut Context<Self>) -> Vec<gpui::AnyElement> {
        let me = cx.entity();
        let rows = self.library.all().iter().map(|t| {
            let (me, id) = (me.clone(), t.id.clone());
            let c = t.colors;
            let swatches = [
                c.canvas,
                c.surface,
                c.foreground,
                c.accent,
                c.done,
                c.blocked,
            ];
            ListRow::new(gpui::SharedString::from(t.id.clone()), t.name.clone())
                .selected(t.id == self.theme)
                .end(
                    h_flex()
                        .gap(tokens::space::XS)
                        .children(swatches.map(|color| {
                            div()
                                .size(tokens::icon::M)
                                .rounded(tokens::radius::S)
                                .border_1()
                                .border_color(theme::colors(cx).input)
                                .bg(color)
                        })),
                )
                .on_click(move |_, cx| me.update(cx, |g, cx| g.choose(id.clone(), cx)))
        });
        vec![
            Card::new()
                .title("Theme")
                .child(v_flex().gap(tokens::space::XXS).children(rows))
                .into_any_element(),
        ]
    }
}

impl Render for Gallery {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let c = theme::colors(cx);
        let me = cx.entity();
        let mut sidebar = Sidebar::new();
        for (i, (name, icon)) in PAGES.into_iter().enumerate() {
            let me = me.clone();
            sidebar = sidebar.entry(name, name, icon, i == self.page, move |_, cx| {
                me.update(cx, |g, cx| {
                    g.page = i;
                    cx.notify();
                })
            });
        }
        let body = match self.page {
            0 => self.controls(cx),
            1 => self.data(cx),
            2 => self.feedback(cx),
            _ => self.themes(cx),
        };
        let theme_name = self
            .library
            .get(&self.theme)
            .map_or("", |t| t.name.as_str())
            .to_owned();
        let close = me.clone();
        h_flex()
            .size_full()
            .items_start()
            .bg(c.canvas)
            .text_color(c.foreground)
            .font_family(tokens::FONT_UI)
            .body()
            .child(sidebar)
            .child(
                v_flex()
                    .flex_1()
                    .h_full()
                    .min_w_0()
                    .child(
                        PageHeader::new(PAGES[self.page].0)
                            .note(format!("Theme: {theme_name}"))
                            .action(
                                Button::new("header-action", "New request")
                                    .kind(ButtonKind::Primary)
                                    .icon(IconName::Plus),
                            ),
                    )
                    // A new id per page, so each starts at its top.
                    .child(ScrollArea::new(("page", self.page)).children(body)),
            )
            .child(
                Dialog::new(
                    "dialog",
                    "Approve and publish?",
                    self.dialog,
                    move |_, cx| {
                        close.update(cx, |g, cx| {
                            g.dialog = false;
                            cx.notify();
                        })
                    },
                )
                .child(KeyValue::new("Commit", "9f2c4e1a7b0d3c5e8f1a2b4c6d8e0f1234567890").mono())
                .child(TextInput::new("Note", &self.empty))
                .action(Button::new("cancel", "Cancel"))
                .action(Button::new("approve", "Approve this commit").kind(ButtonKind::Primary)),
            )
    }
}

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1).cloned())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    gpui_platform::application().with_assets(Assets).run(move |cx: &mut App| {
        factory_ui::init(cx);
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::centered(size(tokens::layout::READING + tokens::layout::SIDEBAR, tokens::layout::READING), cx)),
            titlebar: Some(TitlebarOptions { title: Some(brand::SHORT_NAME.into()), ..Default::default() }),
            ..Default::default()
        };
        cx.open_window(options, |window, cx| {
            let library = Library::shipped();
            let view = cx.new(|cx| {
                let input = |placeholder: &'static str, value: &'static str, window: &mut Window, cx: &mut Context<Gallery>| {
                    cx.new(|cx| {
                        InputState::new(window, cx).placeholder(placeholder).default_value(value)
                    })
                };
                let mut gallery = Gallery {
                    library,
                    theme: brand::DEFAULT_DARK_THEME.into(),
                    page: flag(&args, "--page").and_then(|p| p.parse().ok()).unwrap_or(0).min(PAGES.len() - 1),
                    tab: 0,
                    switch: true,
                    dialog: args.iter().any(|a| a == "--dialog"),
                    empty: input("What should change?", "", window, cx),
                    filled: input("", "Add a health check endpoint", window, cx),
                    long: cx.new(|cx| {
                        TextareaState::new(window, cx)
                            .default_value("The service should answer /health with 200.\nKeep it free of secrets.")
                    }),
                };
                gallery.choose(flag(&args, "--theme").unwrap_or_else(|| brand::DEFAULT_DARK_THEME.into()), cx);
                gallery
            });
            #[cfg(feature = "shots")]
            if let Some(path) = flag(&args, "--shot") {
                let presses = flag(&args, "--tab").and_then(|n| n.parse().ok()).unwrap_or(0);
                factory_ui::shots::save_and_quit(path.into(), presses, window, cx);
            }
            factory_ui::window_root(view, window, cx)
        })
        .expect("cannot open the window");
        cx.activate(true);
    });
}
