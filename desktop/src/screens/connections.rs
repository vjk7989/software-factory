//! Which tool does the work, and how it signs in.

use factory_client::{Connections, SignIn, ToolId, ToolStatus};
use factory_ui::{
    Button, ButtonKind, Card, ErrorNote, KeyValue, PageHeader, Spinner, Status, StatusBadge, Tabs,
    TextInput, h_flex, tokens, v_flex,
};
use gpui::{
    AnyElement, Context, IntoElement, ParentElement as _, SharedString, Styled as _, div,
    prelude::FluentBuilder as _,
};

use super::{failed, loading, on, page};
use crate::{
    app::{App, Ask, PROVIDERS},
    model,
};

impl App {
    pub(super) fn connections_screen(&self, cx: &mut Context<Self>) -> AnyElement {
        if let Some(blocked) = self.without_service("Connections", cx) {
            return blocked;
        }
        let header = PageHeader::new("Connections");
        let all = match &self.connections {
            None => return loading(header, "Looking for tools"),
            Some(Err(error)) => {
                return page(
                    "connections-error",
                    header,
                    vec![failed(&cx.entity(), error)],
                );
            }
            Some(Ok(all)) => all,
        };
        let header = header.note(match &all.selected {
            Some(s) => format!("In use: {}", model::tool_name(s.tool)),
            None => "No tool is chosen yet.".to_owned(),
        });
        let mut body = Vec::new();
        if let Some(error) = self.failures.get(&self.screen) {
            body.push(ErrorNote::new(error.to_owned()).into_any_element());
        }
        body.extend(all.tools.iter().map(|tool| self.tool(tool, all, cx)));
        body.push(self.key_card(all, cx));
        page("connections", header, body)
    }

    fn tool(&self, tool: &ToolStatus, all: &Connections, cx: &mut Context<Self>) -> AnyElement {
        let me = cx.entity();
        let id = tool.id;
        let selected = all.selected.as_ref().filter(|s| s.tool == id);
        let demo = id == ToolId::Demo;
        let mut card = Card::new().title(tool.name.clone());
        if let Some(selected) = selected {
            let how = match (selected.provider, demo) {
                (_, true) => "In use".to_owned(),
                (Some(p), _) => format!("In use with an API key from {}", model::provider_name(p)),
                (None, _) => "In use with its own sign-in".to_owned(),
            };
            let how = match &selected.model {
                Some(model) => format!("{how}, model {model}"),
                None => how,
            };
            card = card.child(h_flex().child(StatusBadge::new(Status::Done, how)));
        }
        if !demo {
            card = card.child(
                KeyValue::new(
                    "Path",
                    tool.path.clone().unwrap_or_else(|| "not found".to_owned()),
                )
                .mono(),
            );
        }
        if tool.path.is_some() {
            let signed = match tool.sign_in {
                SignIn::In => "signed in",
                SignIn::Out => "not signed in",
                SignIn::NotNeeded => "not needed",
                SignIn::Unsupported => "signed in in a way that cannot be used yet",
                SignIn::Unknown => "not known",
            };
            card = card
                .child(KeyValue::new(
                    "Version",
                    tool.version
                        .clone()
                        .unwrap_or_else(|| "did not answer".to_owned()),
                ))
                .child(KeyValue::new("Sign-in", signed))
                .child(KeyValue::new("Billing", model::billing_word(tool.billing)));
        }
        if let Some(note) = &tool.detail {
            card = card.child(KeyValue::new("Note", note.clone()));
        }
        if demo {
            card = card.child(KeyValue::new(
                "Note",
                "Writes one small file, and its review finds nothing. For trying the factory out.",
            ));
        }

        let mut actions = h_flex().flex_wrap().gap(tokens::space::S);
        if let Some(install) = tool.install.as_ref().filter(|_| tool.path.is_none()) {
            if install.running {
                card = card.child(
                    h_flex()
                        .gap(tokens::space::S)
                        .child(Spinner::new())
                        .child("Installing"),
                );
            } else {
                actions = actions.child(
                    Button::new(("install", id as usize), "Install…")
                        .on_click(on(&me, move |app, window, cx| {
                            app.ask(Ask::Install(id), window, cx)
                        })),
                );
            }
            if let Some(error) = &install.error {
                card = card.child(ErrorNote::new(error.clone()));
            }
        }
        let key_only = model::key_only(id);
        if !demo && !key_only && tool.path.is_some() {
            actions = actions.child(
                Button::new(("sign-in", id as usize), "Sign in…")
                    .on_click(on(&me, move |app, _, cx| app.sign_in(id, cx))),
            );
            card = card.child(div().child(
                "Sign in opens a Terminal window with the tool's own sign-in. Come back here when it is done.",
            ));
        }

        let draft = self.drafts[id as usize];
        let key = key_only || draft.key;
        if !demo && !tool.providers.is_empty() && !key_only {
            let me = me.clone();
            card = card.child(Tabs::new(
                SharedString::from(format!("auth-{}", id as usize)),
                ["Own sign-in", "API key"],
                usize::from(draft.key),
                move |i, _, cx| {
                    me.update(cx, |app, cx| {
                        app.drafts[id as usize].key = i == 1;
                        cx.notify();
                    })
                },
            ));
        }
        if !demo && key && !tool.providers.is_empty() {
            let me = me.clone();
            card = card
                .child(KeyValue::new("Provider", "whose key to use"))
                .child(Tabs::new(
                    SharedString::from(format!("provider-{}", id as usize)),
                    tool.providers.iter().map(|p| model::provider_name(*p)),
                    draft.provider,
                    move |i, _, cx| {
                        me.update(cx, |app, cx| {
                            app.drafts[id as usize].provider = i;
                            cx.notify();
                        })
                    },
                ));
        }
        if !demo && let Some(field) = self.models.get(id as usize) {
            card = card.child(TextInput::new("Model", field));
        }
        // Nothing to do where the card asks for what is already in use.
        let change = all.selected.as_ref() != Some(&self.wanted(id, cx));
        let usable = change && (demo || tool.path.is_some());
        actions = actions.child(
            Button::new(
                ("use", id as usize),
                if demo {
                    "Use the demo"
                } else {
                    "Use this tool"
                },
            )
            .kind(ButtonKind::Primary)
            .busy(self.busy)
            .disabled(!usable)
            .on_click(on(&me, move |app, _, cx| app.choose(id, cx))),
        );
        card.child(actions).into_any_element()
    }

    fn key_card(&self, all: &Connections, cx: &mut Context<Self>) -> AnyElement {
        let me = cx.entity();
        let rows = all.providers.iter().filter_map(|provider| {
            let id = provider.id;
            let field = self.key_field(id)?;
            let number = PROVIDERS.iter().position(|p| *p == id)?;
            let typed = !field.read(cx).value().is_empty();
            Some(
                v_flex()
                    .w_full()
                    .gap(tokens::space::S)
                    .child(KeyValue::new(
                        provider.name.clone(),
                        if provider.has_key {
                            "A key is saved. It is not shown again."
                        } else {
                            "No key saved."
                        },
                    ))
                    .child(TextInput::new("New key", field))
                    .child(
                        h_flex()
                            .gap(tokens::space::S)
                            .child(
                                Button::new(("save-key", number), "Save key")
                                    .busy(self.busy)
                                    .disabled(!typed)
                                    .on_click(on(&me, move |app, window, cx| {
                                        app.save_key(id, window, cx)
                                    })),
                            )
                            .when(provider.has_key, |row| {
                                row.child(
                                    Button::new(("delete-key", number), "Delete…")
                                        .kind(ButtonKind::Danger)
                                        .on_click(on(&me, move |app, window, cx| {
                                            app.ask(Ask::DeleteKey(id), window, cx)
                                        })),
                                )
                            }),
                    ),
            )
        });
        Card::new()
            .title("API keys")
            .child("Keys are kept in this computer's key store.")
            .children(rows.collect::<Vec<_>>())
            .into_any_element()
    }
}
