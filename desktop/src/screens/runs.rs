//! Every run, newest first.

use factory_ui::{
    Button, ButtonKind, Card, EmptyState, ErrorNote, IconName, ListRow, PageHeader, StatusBadge,
    tokens, v_flex,
};
use gpui::{AnyElement, Context, IntoElement, ParentElement as _, SharedString, Styled as _};

use super::{failed, loading, on, page, whole};
use crate::{
    app::{App, Ask, Screen},
    model,
};

impl App {
    pub(super) fn runs(&self, cx: &mut Context<Self>) -> AnyElement {
        if let Some(blocked) = self.without_service("Runs", cx) {
            return blocked;
        }
        let me = cx.entity();
        let new = |id: &'static str| {
            Button::new(id, "New request")
                .kind(ButtonKind::Primary)
                .icon(IconName::Plus)
                .on_click(on(&me, |app, window, cx| {
                    app.ask(Ask::NewRequest, window, cx)
                }))
        };
        let header = PageHeader::new("Runs");
        let state = match &self.state {
            None => return loading(header, "Loading runs"),
            Some(Err(error)) => {
                return page("runs-error", header, vec![failed(&me, error)]);
            }
            Some(Ok(state)) => state,
        };
        let header = header
            .note(format!(
                "{} · branch {}",
                state.config.repo_path, state.config.base_branch
            ))
            .action(new("new-run"));

        let mut body = Vec::new();
        if let Some(error) = self.failures.get(&self.screen) {
            body.push(ErrorNote::new(error.to_owned()).into_any_element());
        }
        if matches!(&self.connections, Some(Ok(all)) if all.selected.is_none()) {
            body.push(
                ErrorNote::new("No tool is chosen, so nothing can be built. Choose one first.")
                    .action(
                        Button::new("to-connections", "Open Connections")
                            .on_click(on(&me, |app, _, cx| app.go(Screen::Connections, cx))),
                    )
                    .into_any_element(),
            );
        }
        if state.runs.is_empty() {
            if body.is_empty() {
                return whole(
                    header,
                    EmptyState::new(
                        IconName::Runs,
                        "No runs yet",
                        "Ask for a change to start one.",
                    )
                    .action(new("first-run")),
                );
            }
            body.push(
                Card::new()
                    .title("No runs yet")
                    .child("Choose a tool, then ask for a change.")
                    .into_any_element(),
            );
            return page("runs", header, body);
        }
        let rows = state.runs.iter().map(|run| {
            let (status, word) = model::state_word(run.state);
            let why = run
                .reason
                .as_deref()
                .and_then(|r| r.lines().next())
                .map(|r| format!(" · {r}"))
                .unwrap_or_default();
            let (me, id) = (me.clone(), run.id.clone());
            ListRow::new(SharedString::from(run.id.clone()), run.title.clone())
                .note(format!("{}{why}", model::when(&run.updated_at)))
                .end(StatusBadge::new(status, word))
                .on_click(move |_, cx| {
                    let id = id.clone();
                    me.update(cx, |app, cx| app.go(Screen::Run(id), cx))
                })
        });
        body.push(
            Card::new()
                .child(v_flex().gap(tokens::space::XXS).children(rows))
                .into_any_element(),
        );
        page("runs", header, body)
    }
}
