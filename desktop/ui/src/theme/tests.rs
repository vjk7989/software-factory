use super::*;

#[test]
fn a_bad_colour_names_the_file_and_key() {
    for (text, key) in [
        (r##"{"background":"#12"}"##, "background"),
        (r##"{"colors":{"muted":"blue"}}"##, "colors.muted"),
        (
            r##"{"colors":{"future_key":"#zzzzzz"}}"##,
            "colors.future_key",
        ),
        (r##"{"ansi":["#000"]}"##, "ansi"),
        (r##"{"cursor":7}"##, "cursor"),
    ] {
        let error = Theme::parse("mine", text).unwrap_err();
        assert!(
            error.starts_with("mine.json: ") && error.contains(key),
            "{error}"
        );
    }
}

#[test]
fn all_three_colour_forms_load() {
    assert_eq!(parse_color("#abc"), parse_color("#aabbccff"));
    assert_eq!(parse_color("#aabbcc"), parse_color("#aabbccff"));
    assert_eq!(parse_color("aabbcc"), None);
    assert_eq!(parse_color("#+1234a"), None);
}

#[test]
fn missing_colours_come_from_the_built_in_theme_of_that_appearance() {
    let dark = Theme::parse("d", "{}").unwrap();
    assert_eq!(dark.colors, builtin_base(Appearance::Dark));
    let light = Theme::parse(
        "l",
        r##"{"appearance":"light","colors":{"accent":"#f00"}}"##,
    )
    .unwrap();
    let mut expected = builtin_base(Appearance::Light);
    expected.accent = parse_color("#f00").unwrap();
    assert_eq!(light.colors, expected);
}

#[test]
fn a_hyperox_palette_file_keeps_its_own_look() {
    let theme = Library::shipped().get("atom-one-dark").unwrap().clone();
    assert_eq!(theme.appearance, Appearance::Dark);
    assert_eq!(theme.colors.surface, parse_color("#21252b").unwrap());
    assert_eq!(theme.colors.accent, parse_color("#61afef").unwrap());
}

#[test]
fn the_built_in_files_name_every_colour() {
    for text in [DARK, LIGHT] {
        let raw: Value = serde_json::from_str(text).unwrap();
        for key in Colors::KEYS {
            let given = raw["colors"].get(key).is_some()
                || matches!(*key, "code_foreground" | "selection" | "cursor");
            assert!(given, "{key}");
        }
    }
}

#[test]
fn unknown_keys_survive_a_save() {
    let text = r##"{"name":"Mine","later":{"a":1},"colors":{"glow":"#123456"}}"##;
    let saved = Theme::parse("mine", text).unwrap().to_json();
    let saved: Value = serde_json::from_str(&saved).unwrap();
    assert_eq!(saved, serde_json::from_str::<Value>(text).unwrap());
}

#[test]
fn the_setting_picks_by_appearance_and_survives_a_missing_theme() {
    let library = Library::shipped();
    let mut choice = Choice {
        light: "soft-pop".into(),
        dark: "gone".into(),
        ..Choice::default()
    };
    assert_eq!(library.pick(&choice, Appearance::Light).id, "soft-pop");
    assert_eq!(
        library.pick(&choice, Appearance::Dark).id,
        brand::DEFAULT_DARK_THEME
    );
    choice.follow_system = false;
    choice.fixed = "voltage".into();
    assert_eq!(library.pick(&choice, Appearance::Light).id, "voltage");
}

#[test]
fn a_users_file_cannot_replace_a_built_in_theme() {
    let folder = std::env::temp_dir().join(format!("factory-themes-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    for (name, text) in [("factory-dark", "{}"), ("mine", "{}"), ("broken", "[")] {
        std::fs::write(folder.join(format!("{name}.json")), text).unwrap();
    }
    let mut library = Library::shipped();
    let errors = library.load_folder(&folder);
    std::fs::remove_dir_all(&folder).unwrap();
    assert!(library.get("mine").is_some() && library.get("broken").is_none());
    assert_eq!(errors.len(), 2, "{errors:?}");
}

/// Text pairs the components draw.
fn text_pairs(c: &Colors) -> Vec<(&'static str, Hsla, Hsla)> {
    let mut pairs = Vec::new();
    for (ground_name, ground) in [
        ("canvas", c.canvas),
        ("surface", c.surface),
        ("chrome", c.chrome),
        ("popover", c.popover),
    ] {
        pairs.push((ground_name, c.foreground, ground));
        pairs.push((ground_name, c.muted, ground));
    }
    pairs.push(("code", c.code_foreground, c.background));
    pairs.push(("primary button", c.accent_foreground, c.accent));
    pairs.push(("raised", c.foreground, c.raised));
    pairs
}

#[test]
fn our_two_themes_are_readable() {
    let library = Library::shipped();
    for id in [brand::DEFAULT_DARK_THEME, brand::DEFAULT_LIGHT_THEME] {
        let c = library.get(id).unwrap().colors;
        for (ground, text, under) in text_pairs(&c) {
            let ratio = contrast(text, under);
            assert!(ratio >= 4.5, "{id} {ground}: {ratio:.2}");
        }
        // Graphics that carry meaning: state icons, field edges, focus ring.
        for (name, colour) in [
            ("working", c.working),
            ("blocked", c.blocked),
            ("done", c.done),
            ("idle", c.idle),
            ("accent", c.accent),
            ("input", c.input),
            ("ring", c.ring),
        ] {
            let ratio = contrast(colour, c.surface);
            assert!(ratio >= 3.0, "{id} {name}: {ratio:.2}");
        }
    }
}

/// The HyperOx files are loaded unchanged, so their faint secondary colours
/// are theirs. Their body text still has to be readable.
#[test]
fn every_shipped_theme_has_readable_body_text() {
    for theme in Library::shipped().all() {
        let c = theme.colors;
        for (ground, under) in [
            ("canvas", c.canvas),
            ("surface", c.surface),
            ("chrome", c.chrome),
        ] {
            let ratio = contrast(c.foreground, under);
            assert!(ratio >= 4.5, "{} {ground}: {ratio:.2}", theme.id);
        }
    }
}

#[test]
fn only_small_regular_files_are_read_as_themes() {
    let folder = std::env::temp_dir().join(format!("factory-theme-files-{}", std::process::id()));
    std::fs::create_dir_all(folder.join("folder.json")).unwrap();
    std::fs::write(folder.join("huge.json"), " ".repeat((1 << 20) + 1)).unwrap();
    let mut library = Library::shipped();
    let shipped = library.all().len();
    let errors = library.load_folder(&folder);
    std::fs::remove_dir_all(&folder).unwrap();
    assert_eq!(library.all().len(), shipped);
    assert_eq!(
        errors,
        [
            "folder.json: not a regular file",
            "huge.json: larger than 1 MB"
        ]
    );
}
