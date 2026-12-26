//! Screens use only components and tokens: no colour and no raw size.

use std::path::Path;

/// Whether a line makes a colour or a size of its own.
fn raw_value(line: &str) -> bool {
    let hex_colour = line.split("\"#").skip(1).any(|rest| {
        let digits = rest.split('"').next().unwrap_or("");
        matches!(digits.len(), 3 | 6 | 8) && digits.bytes().all(|b| b.is_ascii_hexdigit())
    });
    let colour_call = ["rgb(", "rgba(", "hsla("].iter().any(|c| line.contains(c));
    // `px(` makes a size; `.px(token)` only sets the padding on the x axis.
    let size = line
        .match_indices("px(")
        .any(|(at, _)| !line[..at].ends_with('.'));
    hex_colour || colour_call || size
}

fn check(folder: &Path, found: &mut Vec<String>) {
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            check(&path, found);
            continue;
        }
        for (number, line) in std::fs::read_to_string(&path).unwrap().lines().enumerate() {
            if raw_value(line) {
                found.push(format!(
                    "{}:{}: {}",
                    path.display(),
                    number + 1,
                    line.trim()
                ));
            }
        }
    }
}

#[test]
fn screen_files_have_no_colours_or_sizes() {
    let mut found = Vec::new();
    check(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut found,
    );
    assert!(found.is_empty(), "{}", found.join("\n"));
}

#[test]
fn the_rule_catches_what_it_should() {
    for bad in [
        ".w(px(4.))",
        "gpui::px(1.0)",
        "rgb(0x000000)",
        "hsla(0.,0.,0.,1.)",
        "c(\"#fff\")",
    ] {
        assert!(raw_value(bad), "{bad}");
    }
    for good in [
        ".px(tokens::space::S)",
        "format!(\"#{}\", run.number)",
        "\"#1234\"",
    ] {
        assert!(!raw_value(good), "{good}");
    }
}
