//! One run: where it stands, what was made, and what a person can do.

use factory_client::{RunDetail, RunEvent, Severity};
use factory_ui::{
    Badge, Button, ButtonKind, Card, CodeBlock, DiffView, ErrorNote, IconName, KeyValue,
    PageHeader, RightToLeftTag, Status, StatusBadge, h_flex, right_to_left, theme,
    tokens::{self, Type as _},
    v_flex, visible, visible_line,
};
use gpui::{
    AnyElement, Context, Entity, IntoElement, ParentElement as _, SharedString, Styled as _, div,
    prelude::FluentBuilder as _,
};

use super::{failed, loading, on, page};
use crate::{
    app::{App, Ask, Screen},
    model,
};

/// A part of a card: a heading line and what belongs to it.
fn part() -> gpui::Div {
    v_flex().w_full().gap(tokens::space::XS)
}

impl App {
    pub(super) fn run(&self, id: &str, cx: &mut Context<Self>) -> AnyElement {
        if let Some(blocked) = self.without_service("Run", cx) {
            return blocked;
        }
        let me = cx.entity();
        let back = Button::icon_only("back", IconName::Back, "Back to runs")
            .on_click(on(&me, |app, _, cx| app.go(Screen::Runs, cx)));
        let (detail, diff) = match &self.detail {
            None => return loading(PageHeader::new("Run").back(back), "Loading the run"),
            Some(Err(error)) => {
                return page(
                    "run-error",
                    PageHeader::new("Run").back(back),
                    vec![failed(&me, error)],
                );
            }
            Some(Ok(both)) => both,
        };
        let run = &detail.run;
        let offer = model::offer(run.state);
        let mut header = PageHeader::new(run.title.clone())
            .note(format!(
                "Run {} · updated {}",
                run.id,
                model::when(&run.updated_at)
            ))
            .back(back);
        let ask = |button: Button, ask: Ask| {
            button
                .busy(self.busy)
                .on_click(on(&me, move |app, window, cx| {
                    app.ask(ask.clone(), window, cx)
                }))
        };
        if offer.cancel {
            header = header.action(ask(
                Button::new("cancel-run", "Cancel run").kind(ButtonKind::Quiet),
                Ask::Cancel(id.to_owned()),
            ));
        }
        if offer.retry {
            let run = id.to_owned();
            header = header.action(
                Button::new("retry", "Retry")
                    .kind(ButtonKind::Primary)
                    .busy(self.busy)
                    .on_click(on(&me, move |app, _, cx| {
                        app.act(run.clone(), factory_client::Action::Retry, cx)
                    })),
            );
        }
        if offer.decide {
            header = header.action(ask(
                Button::new("reject", "Reject").kind(ButtonKind::Danger),
                Ask::Reject(id.to_owned()),
            ));
            if let Some(sha) = &run.head_sha {
                header = header.action(ask(
                    Button::new("approve", "Approve")
                        .kind(ButtonKind::Primary)
                        .icon(IconName::Approve),
                    Ask::Approve {
                        run: id.to_owned(),
                        sha: sha.clone(),
                    },
                ));
            }
        }

        let mut body = Vec::new();
        if let Some(error) = self.failures.get(&self.screen) {
            body.push(ErrorNote::new(error.to_owned()).into_any_element());
        }
        let (status, word) = model::state_word(run.state);
        let mut about = Card::new().child(
            h_flex()
                .flex_wrap()
                .gap(tokens::space::S)
                .child(StatusBadge::new(status, word))
                .children(model::stages(detail).map(|(name, status, word)| {
                    StatusBadge::new(status, format!("{name}: {word}"))
                })),
        );
        if let Some(reason) = &run.reason {
            about = about.child(KeyValue::new("Reason", reason.clone()));
        }
        if let Some(feedback) = &run.feedback {
            about = about.child(KeyValue::new("To be fixed", feedback.clone()));
        }
        if !run.description.is_empty() {
            about = about.child(KeyValue::new("Request", run.description.clone()));
        }
        if let Some(branch) = &run.branch {
            about = about.child(KeyValue::new("Branch", branch.clone()).mono());
        }
        if let Some(sha) = &run.head_sha {
            about = about.child(KeyValue::new("Commit", sha.clone()).mono());
        }
        body.push(about.into_any_element());

        body.extend(self.checks(detail, cx));
        body.extend(review(detail, cx));
        body.extend(changes(detail, diff, &me));
        body.extend(agents(detail));
        body.extend(model::accepted(detail).next().map(|_| events(detail, cx)));
        page(SharedString::from(format!("run-{id}")), header, body)
    }

    fn checks(&self, detail: &RunDetail, cx: &mut Context<Self>) -> Option<AnyElement> {
        let results = model::check_results(detail)?;
        let me = cx.entity();
        let c = theme::colors(cx);
        let rows = results.iter().enumerate().map(|(number, result)| {
            let passed = result.exit_code == Some(0);
            let open = self.open_logs.contains(&result.name) || !passed;
            let name = result.name.clone();
            part()
                .child(
                    h_flex()
                        .gap(tokens::space::S)
                        .child(StatusBadge::new(
                            if passed {
                                Status::Done
                            } else {
                                Status::NeedsPerson
                            },
                            if passed { "Passed" } else { "Failed" },
                        ))
                        .child(visible_line(&result.name))
                        .child(div().flex_1().small().text_color(c.muted).child(format!(
                            "{} · {:.1} s",
                            model::exit(result.exit_code),
                            result.duration_ms / 1000.
                        )))
                        .when(passed, |row| {
                            row.child(
                                Button::new(
                                    ("log", number),
                                    if open { "Hide log" } else { "Show log" },
                                )
                                .kind(ButtonKind::Quiet)
                                .on_click(on(&me, move |app, _, cx| {
                                    app.toggle_log(name.clone(), cx)
                                })),
                            )
                        }),
                )
                .when(open, |row| {
                    let log = if result.log.is_empty() {
                        "(no output)".to_owned()
                    } else {
                        result.log.clone()
                    };
                    row.child(CodeBlock::new(("check-log", number), log))
                })
        });
        Some(
            Card::new()
                .title("Checks")
                .children(rows.collect::<Vec<_>>())
                .into_any_element(),
        )
    }
}

fn review(detail: &RunDetail, cx: &mut Context<App>) -> Option<AnyElement> {
    let review = model::review(detail)?;
    let c = theme::colors(cx);
    let card = Card::new().title("Review");
    let card = match review {
        None => card.child("The reviewer's answer could not be read."),
        Some(review) => {
            let card = card.child(clipped().child(visible(&review.summary)));
            if review.findings.is_empty() {
                card.child(div().text_color(c.muted).child("No findings."))
            } else {
                card.children(review.findings.iter().map(|finding| {
                    let kind = match finding.severity {
                        Severity::Blocking => "Blocking",
                        Severity::Advice => "Advice",
                        Severity::Other => "Note",
                    };
                    h_flex()
                        .items_start()
                        .gap(tokens::space::S)
                        .child(Badge::new(kind))
                        .children(
                            finding
                                .file
                                .as_deref()
                                .filter(|file| right_to_left(file))
                                .map(|_| RightToLeftTag),
                        )
                        .child(clipped().flex_1().child(match &finding.file {
                            Some(file) => {
                                format!("{}: {}", visible_line(file), visible(&finding.message))
                            }
                            None => visible(&finding.message).to_string(),
                        }))
                }))
            }
        }
    };
    Some(card.into_any_element())
}

/// Keeps stacked accents in an agent's text from drawing over what is around it.
fn clipped() -> gpui::Div {
    div().min_w_0().overflow_hidden()
}

fn changes(detail: &RunDetail, diff: &str, app: &Entity<App>) -> Option<AnyElement> {
    let files = model::changed_files(detail);
    if diff.is_empty() && files.is_empty() {
        return None;
    }
    let mut card = Card::new().title("Changes");
    if let Some(warning) = model::left_out(diff, detail.run.branch.as_deref()) {
        card = card.child(ErrorNote::new(warning));
    }
    if !files.is_empty() {
        card = card.child(v_flex().mono().small().gap(tokens::space::XXS).children(
            files.iter().map(|f| {
                h_flex()
                    .gap(tokens::space::S)
                    .child(clipped().child(visible_line(f)))
                    .when(right_to_left(f), |row| row.child(RightToLeftTag))
            }),
        ));
    }
    if !diff.is_empty() {
        // Its own state, scroll position included, for each commit.
        let commit = detail.run.head_sha.clone().unwrap_or_default();
        let id = SharedString::from(format!("diff-{}-{commit}", detail.run.id));
        let app = app.clone();
        card = card.child(
            DiffView::new(id, diff.to_owned())
                .on_end(move |_, cx| app.update(cx, |app, cx| app.saw_end(commit.clone(), cx))),
        );
    }
    Some(card.into_any_element())
}

/// Which tool did each build and review, on what, and with how much.
fn agents(detail: &RunDetail) -> Option<AnyElement> {
    let rows: Vec<_> = model::accepted(detail)
        .filter_map(|e| {
            let (stage, attempt, tool) = match &e.event {
                RunEvent::WorkerExit { attempt, r#use, .. } => ("Build", attempt, r#use),
                RunEvent::ReviewDone { attempt, r#use, .. } => ("Review", attempt, r#use),
                _ => return None,
            };
            let used = tool
                .as_ref()
                .map_or_else(|| "No tool ran".to_owned(), model::used);
            Some(KeyValue::new(format!("{stage} {attempt}"), used))
        })
        .collect();
    (!rows.is_empty()).then(|| {
        Card::new()
            .title("Agents")
            .children(rows)
            .into_any_element()
    })
}

fn events(detail: &RunDetail, cx: &mut Context<App>) -> AnyElement {
    let c = theme::colors(cx);
    Card::new()
        .title("Events")
        .children(model::accepted(detail).map(|stored| {
            let (what, note) = model::event(stored);
            part()
                .child(what)
                .child(div().small().text_color(c.muted).child(visible(&note)))
        }))
        .into_any_element()
}
