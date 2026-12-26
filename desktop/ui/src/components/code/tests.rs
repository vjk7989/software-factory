use gpui::px;

use super::{CHUNK, Diff, Kind, Row, copied, keeps_wheel, rows};

fn diff_rows(text: &str) -> Vec<Row> {
    let mut diff = Diff::default();
    rows(text, |line| diff.kind(line))
}

fn all(rows: &[Row]) -> String {
    copied(
        rows,
        ((0, 0), (rows.len() - 1, rows[rows.len() - 1].text.len())),
    )
}

#[test]
fn plus_and_minus_runs_inside_a_hunk_are_changes_not_headers() {
    use Kind::{Added, Header, Hunk, Removed, Text};
    let text = "diff --git a/a.c b/a.c\nindex 1..2 100644\n--- a/a.c\n+++ b/a.c\n\
                @@ -1,3 +1,3 @@ int main\n x\n--- counter;\n+++ counter;\n y\n\
                \\ No newline at end of file\n\
                diff --git a/b b/b\nnew file mode 100644\n--- /dev/null\n+++ b/b\n\
                @@ -0,0 +1 @@\n+++i;\n";
    let kinds: Vec<Kind> = diff_rows(text).iter().map(|r| r.kind).collect();
    assert_eq!(
        kinds,
        [
            Header, Header, Header, Header, Hunk, Text, Removed, Added, Text, Text, Header, Header,
            Header, Header, Hunk, Added
        ]
    );
}

#[test]
fn a_long_diff_is_all_there() {
    let mut text = "diff --git a/a b/a\n@@ -0,0 +1,3000 @@\n".to_owned();
    for n in 0..3000 {
        text.push_str(&format!("+line {n}\n"));
    }
    let rows = diff_rows(&text);
    assert_eq!(rows.len(), 3002);
    assert!(rows[2..].iter().all(|r| r.kind == Kind::Added));
    assert_eq!(all(&rows) + "\n", text);
}

#[test]
fn an_enormous_line_is_drawn_in_parts_and_copied_as_one() {
    let line = format!("+{}é中{}", "a".repeat(CHUNK * 2), "hidden();");
    let text = format!("@@ -0,0 +1 @@\n{line}\n");
    let rows = diff_rows(&text);
    assert_eq!(rows.len(), 4);
    assert!(rows[1..].iter().all(|r| r.kind == Kind::Added));
    assert_eq!(all(&rows) + "\n", text);
}

#[test]
fn a_part_of_the_text_is_copied_as_it_is_shown() {
    let rows = rows("one\n\ttwo\u{202E}\nthree", |_| Kind::Text);
    assert_eq!(copied(&rows, ((0, 1), (2, 3))), "ne\n\ttwo\\u{202E}\nthr");
}

#[test]
fn lines_with_right_to_left_letters_are_marked() {
    let rows = rows("a = 1\nb = \u{05D0}", |_| Kind::Text);
    let marked: Vec<bool> = rows.iter().map(|r| r.right_to_left).collect();
    assert_eq!(marked, [false, true]);
}

#[test]
fn the_services_cut_marker_stands_out() {
    let rows = diff_rows("@@ -1,9 +1,9 @@\n a\n[diff cut: only the first 9 characters are shown]");
    assert_eq!(rows[2].kind, Kind::Warning);
}

#[test]
fn the_box_keeps_the_wheel_until_its_end_is_drawn() {
    let (down, up) = (px(-40.), px(40.));
    // At what looks like the bottom, but the end has not been drawn.
    assert!(keeps_wheel(down, px(90_000.), false));
    assert!(!keeps_wheel(down, px(90_000.), true));
    assert!(keeps_wheel(up, px(10.), true));
    assert!(!keeps_wheel(up, px(0.), false));
}
