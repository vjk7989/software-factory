//! The questions asked before something is done.

use factory_ui::{Button, ButtonKind, Dialog, ErrorNote, KeyValue, TextArea, TextInput};
use gpui::{AnyElement, Context, Focusable as _, IntoElement, ParentElement as _};

use super::on;
use crate::{
    app::{App, Ask},
    model,
};

impl App {
    pub(super) fn dialog(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let ask = self.ask.as_ref()?;
        let me = cx.entity();
        let (title, yes, kind) = match ask {
            Ask::NewRequest => ("New request".to_owned(), "Start", ButtonKind::Primary),
            Ask::Approve { .. } => (
                "Approve and publish?".to_owned(),
                "Approve this commit",
                ButtonKind::Primary,
            ),
            Ask::Reject(_) => ("Reject".to_owned(), "Reject", ButtonKind::Danger),
            Ask::Cancel(_) => (
                "Cancel this run?".to_owned(),
                "Cancel run",
                ButtonKind::Danger,
            ),
            Ask::Install(tool) => (
                format!("Install {}?", model::tool_name(*tool)),
                "Install",
                ButtonKind::Primary,
            ),
            Ask::DeleteKey(provider) => (
                format!("Delete the {} key?", model::provider_name(*provider)),
                "Delete key",
                ButtonKind::Danger,
            ),
        };
        let close = me.clone();
        let mut dialog = Dialog::new("ask", title, true, move |_, cx| {
            close.update(cx, |app, cx| app.dismiss(cx))
        });
        match ask {
            Ask::NewRequest => {
                dialog = dialog
                    .first_focus(self.title.read(cx).focus_handle(cx))
                    .child(TextInput::new("Title", &self.title))
                    .child(TextArea::new("Description", &self.description));
            }
            Ask::Approve { run, sha } => {
                if let Some(Ok((detail, diff))) = &self.detail
                    && detail.run.id == *run
                    && let Some(warning) = model::left_out(diff, detail.run.branch.as_deref())
                {
                    dialog = dialog.child(ErrorNote::new(warning));
                }
                dialog = dialog
                    .child("This commit, and no other, will be published:")
                    .child(KeyValue::new("Commit", sha.clone()).mono());
                let diff = matches!(&self.detail, Some(Ok((d, diff)))
                    if d.run.id == *run && !diff.is_empty());
                if diff && !self.seen_end.contains(sha) {
                    dialog = dialog.child("You have not scrolled to the end of the change.");
                }
            }
            Ask::Reject(_) => {
                dialog = dialog
                    .first_focus(self.comment.read(cx).focus_handle(cx))
                    .child(TextArea::new("Comment (required)", &self.comment));
            }
            Ask::Cancel(_) => {
                dialog = dialog.child("Its work stops. The branch is kept.");
            }
            Ask::Install(tool) => {
                let install = match &self.connections {
                    Some(Ok(all)) => all
                        .tools
                        .iter()
                        .find(|t| t.id == *tool)
                        .and_then(|t| t.install.as_ref()),
                    _ => None,
                };
                if let Some(install) = install {
                    dialog = dialog
                        .child(KeyValue::new("Package", install.package.clone()).mono())
                        .child(KeyValue::new("Version", install.version.clone()).mono())
                        .child(KeyValue::new("Folder", install.folder.clone()).mono());
                }
            }
            Ask::DeleteKey(_) => {
                dialog = dialog.child("It is removed from this computer's key store.");
            }
        }
        if let Some(error) = &self.error {
            dialog = dialog.child(ErrorNote::new(error.clone()));
        }
        let no = if matches!(ask, Ask::Cancel(_)) {
            "Keep it"
        } else {
            "Cancel"
        };
        Some(
            dialog
                .action(Button::new("ask-no", no).on_click(on(&me, |app, _, cx| app.dismiss(cx))))
                .action(
                    Button::new("ask-yes", yes)
                        .kind(kind)
                        .busy(self.busy)
                        .disabled(!self.ready(cx))
                        .on_click(on(&me, |app, _, cx| app.confirm(cx))),
                )
                .into_any_element(),
        )
    }
}
