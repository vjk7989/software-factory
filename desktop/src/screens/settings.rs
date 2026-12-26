//! The theme, and what this program is made of.

use factory_ui::{
    Button, Card, ErrorNote, IconName, KeyValue, ListRow, PageHeader, Switch, brand, h_flex,
    theme::Appearance, tokens, v_flex,
};
use gpui::{AnyElement, Context, IntoElement, ParentElement as _, SharedString, Styled as _};

use super::{on, page};
use crate::{
    app::{App, Screen},
    model,
};

#[derive(Clone, Copy)]
enum Slot {
    Fixed,
    Light,
    Dark,
}

impl App {
    fn themes(&self, slot: Slot, title: &'static str, cx: &mut Context<Self>) -> AnyElement {
        let me = cx.entity();
        let chosen = match slot {
            Slot::Fixed => &self.choice.fixed,
            Slot::Light => &self.choice.light,
            Slot::Dark => &self.choice.dark,
        };
        let wanted = match slot {
            Slot::Fixed => None,
            Slot::Light => Some(Appearance::Light),
            Slot::Dark => Some(Appearance::Dark),
        };
        let rows = self
            .library
            .all()
            .iter()
            .filter(|t| wanted.is_none_or(|a| t.appearance == a))
            .map(|t| {
                let (me, id) = (me.clone(), t.id.clone());
                let current = t.id == *chosen;
                let row = ListRow::new(
                    SharedString::from(format!("{title}-{}", t.id)),
                    t.name.clone(),
                )
                .selected(current)
                .on_click(move |window, cx| {
                    let id = id.clone();
                    me.update(cx, |app, cx| {
                        let mut choice = app.choice.clone();
                        match slot {
                            Slot::Fixed => choice.fixed = id,
                            Slot::Light => choice.light = id,
                            Slot::Dark => choice.dark = id,
                        }
                        app.set_choice(choice, window, cx);
                    })
                });
                if current {
                    row.end(factory_ui::Icon::new(IconName::Check))
                } else {
                    row
                }
            });
        Card::new()
            .title(title)
            .child(v_flex().gap(tokens::space::XXS).children(rows))
            .into_any_element()
    }

    pub(super) fn settings(&self, cx: &mut Context<Self>) -> AnyElement {
        let me = cx.entity();
        let mut about = Card::new()
            .title("About")
            .child(KeyValue::new("Name", brand::NAME))
            .child(KeyValue::new("Version", env!("CARGO_PKG_VERSION")));
        if !brand::WEBSITE.is_empty() {
            about = about.child(KeyValue::new("Website", brand::WEBSITE));
        }
        let about = about.child(
            h_flex().child(
                Button::new("licences", "Licences")
                    .icon(IconName::File)
                    .on_click(on(&me, |app, _, cx| app.go(Screen::Licences, cx))),
            ),
        );

        let follow = me.clone();
        let mut body = vec![
            Card::new()
                .title("Appearance")
                .child(Switch::new(
                    "follow",
                    "Follow the system's light and dark",
                    self.choice.follow_system,
                    move |on, window, cx| {
                        follow.update(cx, |app, cx| {
                            let mut choice = app.choice.clone();
                            choice.follow_system = on;
                            app.set_choice(choice, window, cx);
                        })
                    },
                ))
                .into_any_element(),
            about.into_any_element(),
        ];
        body.extend(
            self.theme_errors
                .iter()
                .map(|e| ErrorNote::new(e.clone()).into_any_element()),
        );
        if self.choice.follow_system {
            body.push(self.themes(Slot::Light, "Light theme", cx));
            body.push(self.themes(Slot::Dark, "Dark theme", cx));
        } else {
            body.push(self.themes(Slot::Fixed, "Theme", cx));
        }
        page("settings", PageHeader::new("Settings"), body)
    }

    pub(super) fn licences(&self, cx: &mut Context<Self>) -> AnyElement {
        let back = Button::icon_only("back", IconName::Back, "Back to settings")
            .on_click(on(&cx.entity(), |app, _, cx| app.go(Screen::Settings, cx)));
        let rows = model::licences(include_str!("../../../THIRD_PARTY.md"));
        let cards = rows.into_iter().map(|[file, from, licence, changed]| {
            Card::new()
                .child(KeyValue::new("Files", file))
                .child(KeyValue::new("From", from))
                .child(KeyValue::new("Licence", licence))
                .child(KeyValue::new("Changes", changed))
                .into_any_element()
        });
        let header = PageHeader::new("Licences")
            .note("Code and assets taken from other projects")
            .back(back);
        page("licences", header, cards.collect())
    }
}
