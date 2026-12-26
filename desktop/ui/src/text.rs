//! Text a person checks before deciding: every character is visible and no two
//! are drawn as one. [`crate::CodeBlock`] and [`crate::DiffView`] draw it.

use std::{fmt::Write as _, ops::Range};

use gpui::SharedString;

/// Characters that show nothing, reorder what is around them or pass for a
/// plain space: controls, Unicode's `Default_Ignorable_Code_Point`, spaces
/// other than U+0020, fillers, noncharacters, private use (the font decides
/// what, if anything, is drawn) and the planes nothing is assigned in.
fn misleads(c: char) -> bool {
    match c {
        '\n' | '\t' => false,
        _ if c.is_control() => true,
        _ if u32::from(c) & 0xFFFE == 0xFFFE => true,
        _ => matches!(c,
            '\u{00A0}' | '\u{00AD}' | '\u{034F}' | '\u{061C}' | '\u{115F}' | '\u{1160}'
            | '\u{1680}' | '\u{17B4}' | '\u{17B5}' | '\u{180B}'..='\u{180F}'
            | '\u{2000}'..='\u{200F}' | '\u{2028}'..='\u{202F}' | '\u{205F}'..='\u{206F}'
            | '\u{2800}' | '\u{3000}' | '\u{3164}' | '\u{E000}'..='\u{F8FF}'
            | '\u{FDD0}'..='\u{FDEF}' | '\u{FE00}'..='\u{FE0F}' | '\u{FEFF}' | '\u{FFA0}'
            | '\u{FFF0}'..='\u{FFFC}' | '\u{13430}'..='\u{13440}' | '\u{16FE4}'
            | '\u{1BCA0}'..='\u{1BCA3}' | '\u{1D159}' | '\u{1D173}'..='\u{1D17A}'
            | '\u{40000}'..='\u{10FFFF}'),
    }
}

/// Letters written right to left. They reorder the neutral characters around
/// them on screen, so a line of code that has one reads differently than it
/// runs.
pub fn right_to_left(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(c,
            '\u{0590}'..='\u{08FF}' | '\u{FB1D}'..='\u{FDCF}' | '\u{FDF0}'..='\u{FDFF}'
            | '\u{FE70}'..='\u{FEFC}' | '\u{10800}'..='\u{10FFF}' | '\u{1E800}'..='\u{1EFFF}')
    })
}

fn escape(text: &str, odd: impl Fn(char) -> bool) -> (String, Vec<Range<usize>>) {
    let mut out = String::with_capacity(text.len());
    let mut escapes = Vec::new();
    for c in text.chars() {
        if odd(c) {
            let start = out.len();
            let _ = write!(out, "\\u{{{:04X}}}", u32::from(c));
            escapes.push(start..out.len());
        } else {
            out.push(c);
        }
    }
    (out, escapes)
}

/// The text with every misleading character written as `\u{202E}`, and where
/// those escapes are.
pub(crate) fn escaped(text: &str) -> (String, Vec<Range<usize>>) {
    escape(text, misleads)
}

/// `text` as it is safe to show: see [`misleads`]. Line breaks and tabs stay.
pub fn visible(text: &str) -> SharedString {
    escaped(text).0.into()
}

/// A name or a title, which is one line: a line break or a tab in it is
/// written out too, or the name could pass for more than one, or for a
/// sentence of the app's own.
pub fn visible_line(text: &str) -> SharedString {
    escape(text, |c| c == '\n' || c == '\t' || misleads(c))
        .0
        .into()
}

#[cfg(test)]
mod tests {
    use super::{escaped, right_to_left, visible, visible_line};

    #[test]
    fn misleading_characters_are_written_out() {
        for (bad, shown) in [
            ('\u{202E}', "\\u{202E}"),
            ('\u{202A}', "\\u{202A}"),
            ('\u{2066}', "\\u{2066}"),
            ('\u{2069}', "\\u{2069}"),
            ('\u{200B}', "\\u{200B}"),
            ('\u{200D}', "\\u{200D}"),
            ('\u{200F}', "\\u{200F}"),
            ('\u{061C}', "\\u{061C}"),
            ('\u{FEFF}', "\\u{FEFF}"),
            ('\u{00AD}', "\\u{00AD}"),
            ('\u{2028}', "\\u{2028}"),
            ('\u{E0041}', "\\u{E0041}"),
            ('\u{001B}', "\\u{001B}"),
            ('\r', "\\u{000D}"),
        ] {
            let text = format!("if a{bad}b");
            assert_eq!(visible(&text).as_ref(), format!("if a{shown}b"), "{shown}");
        }
    }

    #[test]
    fn ordinary_text_is_left_alone() {
        let text = "a === b\n\t+++ é 中 \u{1F600} -> !=";
        assert_eq!(escaped(text), (text.to_owned(), Vec::new()));
    }

    #[test]
    fn each_escape_is_marked_where_it_is() {
        let (shown, at) = escaped("é\u{200B}x\u{202E}");
        let marked: Vec<&str> = at.into_iter().map(|r| &shown[r]).collect();
        assert_eq!(marked, ["\\u{200B}", "\\u{202E}"]);
    }

    #[test]
    fn characters_that_draw_nothing_are_written_out() {
        for c in [
            '\u{2800}',
            '\u{FFF0}',
            '\u{FFF8}',
            '\u{FFFC}',
            '\u{2065}',
            '\u{1D159}',
            '\u{16FE4}',
            '\u{FDD0}',
            '\u{FFFF}',
            '\u{1FFFE}',
            '\u{E000}',
            '\u{E0000}',
            '\u{50000}',
            '\u{FE0F}',
            '\u{180F}',
            '\u{3164}',
            '\u{13430}',
        ] {
            assert!(
                visible(&c.to_string()).starts_with("\\u{"),
                "{:04X}",
                u32::from(c)
            );
        }
    }

    #[test]
    fn a_name_is_one_line() {
        assert_eq!(
            visible_line("src/pay.ts\ndocs\t\r").as_ref(),
            "src/pay.ts\\u{000A}docs\\u{0009}\\u{000D}"
        );
    }

    #[test]
    fn right_to_left_letters_are_noticed() {
        assert!(right_to_left("a = \u{05D0} + 1"));
        assert!(right_to_left("\u{0627}"));
        assert!(!right_to_left("a = é + 中 -> \u{FEFF}"));
    }
}
