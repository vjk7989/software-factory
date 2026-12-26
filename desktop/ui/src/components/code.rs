//! Fixed-width text a person checks before deciding: logs and diffs. Every
//! line is there, only the lines on screen are laid out, and a selection
//! copies what lies between its ends, drawn or not.

use std::{cell::RefCell, ops::Range, rc::Rc};

use gpui::{
    AnyElement, App, Bounds, ContentMask, Element, ElementId, GlobalElementId, HighlightStyle,
    Hsla, InspectorElementId, InteractiveElement as _, IntoElement, LayoutId, ListAlignment,
    ListState, ParentElement, Pixels, Point, RenderOnce, SharedString, Styled, StyledText,
    Subscription, TextLayout, Window, canvas, div, fill, list, point, prelude::FluentBuilder as _,
    px,
};
use gpui_base::{
    Scrollbar, ScrollbarMode, TextSelectionContentKey, TextSelectionCoverage,
    TextSelectionEndpoint, TextSelectionEvent, TextSelectionHandle, TextSelectionRegistration,
    TextSelectionSnapshot, v_flex,
};

use crate::{
    RightToLeftTag,
    text::{escaped, right_to_left},
    theme,
    tokens::{self, Type as _},
};

/// A longer line is drawn as several rows, so that one enormous line costs no
/// more than what is on screen. Copied, it is one line again.
const CHUNK: usize = 2000;
/// Up to this much is laid out whole, in the flow of the page. More gets a box
/// of its own that scrolls.
const PLAIN_ROWS: usize = 60;
const PLAIN_BYTES: usize = 8000;
/// Up to this many rows are all measured, so the scrollbar is exact. Measuring
/// costs about 15 KB a row; beyond this a row counts as one unwrapped line
/// until it has been on screen.
const MEASURED_ROWS: usize = 4000;
const LINE: Pixels = px(19.);
/// Of the window's height, what the scrolling box takes.
const BOX_SHARE: f32 = 0.7;

/// Told when the last row of a diff has been wholly on screen.
type Reached = Rc<dyn Fn(&mut Window, &mut App)>;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Text,
    Header,
    Hunk,
    Added,
    Removed,
    Warning,
}

#[derive(Debug)]
struct Row {
    /// Escaped, as it is shown and copied.
    text: SharedString,
    escapes: Vec<Range<usize>>,
    kind: Kind,
    /// The rest of the row above: no line break between them.
    joins: bool,
    right_to_left: bool,
}

/// Where a unified diff is, to tell a `+++` header from an added line that
/// starts with `++`: the `@@` line says how many lines its hunk has.
#[derive(Default)]
struct Diff {
    old: u64,
    new: u64,
    /// Between a `diff ` line and its first `@@`.
    header: bool,
}

impl Diff {
    fn kind(&mut self, line: &str) -> Kind {
        if self.old > 0 || self.new > 0 {
            match line.as_bytes().first() {
                Some(b'+') => {
                    self.new = self.new.saturating_sub(1);
                    return Kind::Added;
                }
                Some(b'-') => {
                    self.old = self.old.saturating_sub(1);
                    return Kind::Removed;
                }
                Some(b' ') | None => {
                    self.old = self.old.saturating_sub(1);
                    self.new = self.new.saturating_sub(1);
                    return Kind::Text;
                }
                // "\ No newline at end of file"
                Some(b'\\') => return Kind::Text,
                // The counts were wrong; read on without them.
                _ => (self.old, self.new) = (0, 0),
            }
        }
        if line.starts_with("diff ") {
            self.header = true;
            Kind::Header
        } else if line.starts_with("@@") {
            self.header = false;
            (self.old, self.new) = counts(line);
            Kind::Hunk
        } else if line.starts_with("[diff cut:") {
            Kind::Warning
        } else if self.header {
            Kind::Header
        } else if line.starts_with('+') {
            Kind::Added
        } else if line.starts_with('-') {
            Kind::Removed
        } else {
            Kind::Text
        }
    }
}

/// The old and new line counts of `@@ -a,b +c,d @@`; a missing count is one.
fn counts(line: &str) -> (u64, u64) {
    let mut ranges = line.split(' ').skip(1);
    let mut count = |sign| {
        ranges
            .next()
            .and_then(|range: &str| range.strip_prefix(sign))
            .map_or(0, |range| match range.split_once(',') {
                Some((_, n)) => n.parse().unwrap_or(0),
                None => 1,
            })
    };
    (count('-'), count('+'))
}

/// Split at `\n` only: a `\r` is part of the line and is shown.
fn rows(text: &str, mut kind: impl FnMut(&str) -> Kind) -> Vec<Row> {
    let text = text.strip_suffix('\n').unwrap_or(text);
    let mut rows = Vec::new();
    for line in text.split('\n') {
        let kind = kind(line);
        let right_to_left = right_to_left(line);
        let mut rest = line;
        let mut joins = false;
        loop {
            let end = rest
                .char_indices()
                .nth(CHUNK)
                .map_or(rest.len(), |(at, _)| at);
            let (part, after) = rest.split_at(end);
            let (shown, escapes) = escaped(part);
            rows.push(Row {
                text: shown.into(),
                escapes,
                kind,
                joins,
                right_to_left,
            });
            if after.is_empty() {
                break;
            }
            rest = after;
            joins = true;
        }
    }
    rows
}

/// A place in the text: a row and a byte in it.
type Place = (usize, usize);

fn pack((row, byte): Place) -> TextSelectionContentKey {
    TextSelectionContentKey::new((row as u64) << 32 | byte as u64)
}

fn unpack(key: TextSelectionContentKey) -> Place {
    let key = key.value();
    ((key >> 32) as usize, (key & 0xFFFF_FFFF) as usize)
}

/// What of `rows` the selection covers, as `owner` sees it.
fn covered(
    snapshot: Option<TextSelectionSnapshot>,
    owner: gpui::EntityId,
    rows: &[Row],
) -> Option<(Place, Place)> {
    let snapshot = snapshot?;
    let last = rows.len().checked_sub(1)?;
    let end = (last, rows[last].text.len());
    let place = |e: TextSelectionEndpoint| {
        (e.entity_id() == Some(owner))
            .then(|| e.content_key().map(unpack))
            .flatten()
    };
    let (anchor, cursor) = (place(snapshot.anchor()), place(snapshot.cursor()));
    let (from, to) = match snapshot.coverage() {
        TextSelectionCoverage::Full => ((0, 0), end),
        TextSelectionCoverage::FromStart => ((0, 0), anchor.or(cursor)?),
        TextSelectionCoverage::ToEnd => (anchor.or(cursor)?, end),
        TextSelectionCoverage::Bounded => {
            let (a, c) = (anchor?, cursor?);
            (a.min(c), a.max(c))
        }
    };
    (from < to).then_some((from, to))
}

/// The bytes of row `number` inside `range`.
fn within(number: usize, row: &Row, (from, to): (Place, Place)) -> Option<Range<usize>> {
    if number < from.0 || number > to.0 {
        return None;
    }
    // A place can outlive the text it was taken in.
    let clamp = |byte: usize| {
        let mut byte = byte.min(row.text.len());
        while !row.text.is_char_boundary(byte) {
            byte -= 1;
        }
        byte
    };
    let start = if number == from.0 { clamp(from.1) } else { 0 };
    let end = if number == to.0 {
        clamp(to.1)
    } else {
        row.text.len()
    };
    Some(start..end.max(start))
}

fn copied(rows: &[Row], range: (Place, Place)) -> String {
    let mut out = String::new();
    for (number, row) in rows.iter().enumerate().take(range.1.0 + 1).skip(range.0.0) {
        if number > range.0.0 && !row.joins {
            out.push('\n');
        }
        if let Some(bytes) = within(number, row, range) {
            out.push_str(&row.text[bytes]);
        }
    }
    out
}

/// What the last frame drew, for hit testing and painting the selection.
#[derive(Default)]
struct Frame {
    /// The box's corner and its scroll offset, as registered.
    origin: Point<Pixels>,
    offset: Point<Pixels>,
    painted: Vec<(usize, Bounds<Pixels>, TextLayout)>,
    /// The width the estimated row heights were given for.
    width: Pixels,
    snapshot: Option<TextSelectionSnapshot>,
    selected: Option<(Place, Place)>,
    /// Where the scrolling box ends, and whether the end row was inside it.
    box_bottom: Pixels,
    end_in_box: bool,
    /// The end has been on screen and that has been said.
    reached: bool,
}

/// Whether a turn of the wheel is the box's alone. Scrolling down it is until
/// the end row has really been drawn inside it: estimated heights can put the
/// scrollbar at the bottom before that.
fn keeps_wheel(by: Pixels, scrolled: Pixels, end_drawn: bool) -> bool {
    (by < px(0.) && !end_drawn) || (by > px(0.) && scrolled > px(0.))
}

/// The row after the last, in the app's own letters and face: no line of a diff
/// or a log can look like it.
fn end_row(
    words: &'static str,
    frame: &Rc<RefCell<Frame>>,
    reached: Option<Reached>,
    cx: &App,
) -> AnyElement {
    let c = theme::colors(cx);
    let frame = frame.clone();
    let watch = canvas(
        |_, _, _| {},
        move |bounds, (), window, cx| {
            let seen = window.content_mask().bounds;
            let mut frame = frame.borrow_mut();
            frame.end_in_box = bounds.bottom() <= frame.box_bottom + px(1.);
            let on_screen =
                bounds.top() >= seen.top() - px(1.) && bounds.bottom() <= seen.bottom() + px(1.);
            if on_screen
                && !frame.reached
                && let Some(reached) = reached.clone()
            {
                frame.reached = true;
                window.defer(cx, move |window, cx| reached(window, cx));
            }
        },
    );
    div()
        .relative()
        .flex()
        .justify_center()
        .w_full()
        .py(tokens::space::XS)
        .border_t_1()
        .border_color(c.border)
        .bg(c.surface)
        .text_color(c.muted)
        .font_family(tokens::FONT_UI)
        .font_weight(gpui::FontWeight::SEMIBOLD)
        .cursor_default()
        .child(words)
        .child(watch.absolute().top_0().left_0().size_full())
        .into_any_element()
}

/// The place nearest to a point in the window, among the rows drawn.
fn place_at(frame: &Frame, at: Point<Pixels>) -> Option<Place> {
    let (first, bounds, _) = frame.painted.iter().min_by_key(|(row, ..)| *row)?;
    if at.y < bounds.top() {
        return Some((*first, 0));
    }
    let row = frame
        .painted
        .iter()
        .filter(|(_, bounds, _)| at.y < bounds.bottom())
        .min_by_key(|(row, ..)| *row);
    match row {
        Some((row, _, layout)) => {
            let byte = layout.index_for_position(at).unwrap_or_else(|near| near);
            Some((*row, byte))
        }
        None => {
            let (last, _, layout) = frame.painted.iter().max_by_key(|(row, ..)| *row)?;
            Some((*last, layout.len()))
        }
    }
}

/// What is kept of one block between frames.
struct Kept {
    text: SharedString,
    rows: Rc<Vec<Row>>,
    scrolls: bool,
    list: ListState,
    selection: TextSelectionHandle,
    frame: Rc<RefCell<Frame>>,
    _refresh: Subscription,
    _heard: Subscription,
}

impl Kept {
    fn new(window: &mut Window, cx: &mut App) -> Self {
        let selection = TextSelectionHandle::new("", cx);
        let frame = Rc::new(RefCell::new(Frame::default()));
        let drawn = frame.clone();
        selection.resolve_content_key_with(
            move |point, _| {
                let frame = drawn.borrow();
                place_at(&frame, point + frame.origin + frame.offset).map(pack)
            },
            cx,
        );
        let refresh = selection.refresh_window_on_change(window, cx);
        let drawn = frame.clone();
        let heard = selection.subscribe(
            move |event, _| match event {
                TextSelectionEvent::SelectionChanged(now) => drawn.borrow_mut().snapshot = *now,
                TextSelectionEvent::Cleared => drawn.borrow_mut().selected = None,
                _ => {}
            },
            cx,
        );
        Self {
            text: SharedString::default(),
            rows: Rc::default(),
            scrolls: false,
            list: ListState::new(0, ListAlignment::Top, px(200.)),
            selection,
            frame,
            _refresh: refresh,
            _heard: heard,
        }
    }

    fn set(&mut self, text: SharedString, diff: bool, cx: &mut App) {
        let mut reading = Diff::default();
        self.rows = Rc::new(rows(&text, |line| {
            if diff { reading.kind(line) } else { Kind::Text }
        }));
        self.scrolls = self.rows.len() > PLAIN_ROWS || text.len() > PLAIN_BYTES;
        self.text = text;
        // A diff always has its end row; a log has one where it can be missed.
        let items = self.rows.len() + usize::from(diff || self.scrolls);
        let list = ListState::new(items, ListAlignment::Top, px(200.));
        self.list = if self.rows.len() <= MEASURED_ROWS {
            list.measure_all()
        } else {
            list
        };
        {
            let mut frame = self.frame.borrow_mut();
            frame.width = px(0.);
            frame.reached = false;
        }
        // The handle holds this callback, so it must not hold the handle.
        let (rows, frame, id) = (
            self.rows.clone(),
            self.frame.clone(),
            self.selection.entity_id(),
        );
        self.selection.copy_with(
            move |_| {
                covered(frame.borrow().snapshot, id, &rows)
                    .map(|range| copied(&rows, range))
                    .unwrap_or_default()
            },
            cx,
        );
    }
}

#[derive(Clone, Copy)]
struct Colors {
    header: Hsla,
    hunk: Hsla,
    added: Hsla,
    removed: Hsla,
    warning: Hsla,
    mark: Hsla,
    selection: Hsla,
}

fn row_element(
    number: usize,
    rows: &Rc<Vec<Row>>,
    frame: &Rc<RefCell<Frame>>,
    colors: Colors,
) -> AnyElement {
    let row = &rows[number];
    let fill = match row.kind {
        Kind::Text => None,
        Kind::Header => Some(colors.header),
        Kind::Hunk => Some(colors.hunk),
        Kind::Added => Some(colors.added),
        Kind::Removed => Some(colors.removed),
        Kind::Warning => Some(colors.warning),
    };
    let mark = HighlightStyle {
        background_color: Some(colors.mark),
        ..Default::default()
    };
    // An empty row keeps its height.
    let shown = if row.text.is_empty() {
        SharedString::from(" ")
    } else {
        row.text.clone()
    };
    let text = RowText {
        number,
        rows: rows.clone(),
        frame: frame.clone(),
        styled: StyledText::new(shown)
            .with_highlights(row.escapes.iter().map(|r| (r.clone(), mark))),
        selection: colors.selection,
    };
    div()
        .flex()
        .items_start()
        .w_full()
        .gap(tokens::space::S)
        .px(tokens::space::M)
        .when_some(fill, |d, color| d.bg(color))
        .child(div().flex_1().min_w_0().child(text))
        .when(row.right_to_left, |d| d.child(RightToLeftTag))
        .into_any_element()
}

/// One row's text, with the selection behind it.
struct RowText {
    number: usize,
    rows: Rc<Vec<Row>>,
    frame: Rc<RefCell<Frame>>,
    styled: StyledText,
    selection: Hsla,
}

impl IntoElement for RowText {
    type Element = Self;

    fn into_element(self) -> Self {
        self
    }
}

impl Element for RowText {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        self.styled.request_layout(id, inspector, window, cx)
    }

    fn prepaint(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.styled
            .prepaint(id, inspector, bounds, &mut (), window, cx);
    }

    fn paint(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        let layout = self.styled.layout().clone();
        let selected = self.frame.borrow().selected;
        let range = selected.and_then(|s| within(self.number, &self.rows[self.number], s));
        if let Some(range) = range.filter(|r| !r.is_empty())
            && let (Some(start), Some(end)) = (
                layout.position_for_index(range.start),
                layout.position_for_index(range.end),
            )
        {
            let height = layout.line_height();
            let color = self.selection;
            let mut band = |from: Point<Pixels>, to_x: Pixels, bottom: Pixels| {
                let to = point(to_x, bottom);
                window.paint_quad(fill(Bounds::from_corners(from, to), color));
            };
            if start.y == end.y {
                band(start, end.x, end.y + height);
            } else {
                band(start, bounds.right(), start.y + height);
                band(
                    point(bounds.left(), start.y + height),
                    bounds.right(),
                    end.y,
                );
                band(point(bounds.left(), end.y), end.x, end.y + height);
            }
        }
        self.frame
            .borrow_mut()
            .painted
            .push((self.number, bounds, layout));
        // Stacked combining marks must not draw over the rows around this one.
        let own = Bounds::from_corners(
            point(bounds.left() - tokens::space::M, bounds.top()),
            point(bounds.right() + tokens::space::M, bounds.bottom()),
        );
        window.with_content_mask(Some(ContentMask { bounds: own }), |window| {
            self.styled
                .paint(id, inspector, bounds, &mut (), &mut (), window, cx);
        });
    }
}

/// The part of the window that takes part in selection for a whole block.
struct Surface {
    id: ElementId,
    child: AnyElement,
    rows: Rc<Vec<Row>>,
    scrolls: Option<ListState>,
    selection: TextSelectionHandle,
    frame: Rc<RefCell<Frame>>,
}

impl IntoElement for Surface {
    type Element = Self;

    fn into_element(self) -> Self {
        self
    }
}

impl Element for Surface {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        Some(self.id.clone())
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        (self.child.request_layout(window, cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.child.prepaint(window, cx);
        // The list forgets every height, estimates too, when its width changes.
        if let Some(list) = self.scrolls.as_ref()
            && self.rows.len() > MEASURED_ROWS
            && self.frame.borrow().width != bounds.size.width
        {
            self.frame.borrow_mut().width = bounds.size.width;
            let at = list.logical_scroll_top();
            // Every item, the end row among them.
            list.reset_with_uniform_height(list.item_count(), LINE);
            list.scroll_to(at);
            window.request_animation_frame();
        }
        let offset = self
            .scrolls
            .as_ref()
            .map_or_else(Point::default, ListState::scroll_px_offset_for_scrollbar);
        {
            let mut frame = self.frame.borrow_mut();
            frame.origin = bounds.origin;
            frame.offset = offset;
        }
        // Its own mask: a drag past its edge then scrolls it, not the page.
        window.with_content_mask(Some(ContentMask { bounds }), |window| {
            let hitbox = window.insert_hitbox(bounds, gpui::HitboxBehavior::Normal);
            let registration = TextSelectionRegistration::new(hitbox, bounds)
                .with_scroll_offset(offset)
                .with_text_bounds(vec![bounds])
                .with_rendered_element(&self.selection, window, cx);
            self.selection.register(registration, window, cx);
        });
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        let snapshot = self.selection.snapshot(cx);
        {
            let mut frame = self.frame.borrow_mut();
            frame.selected = covered(snapshot, self.selection.entity_id(), &self.rows);
            frame.painted.clear();
            frame.box_bottom = bounds.bottom();
            frame.end_in_box = false;
        }
        self.child.paint(window, cx);
    }
}

fn block(
    id: ElementId,
    text: SharedString,
    diff: bool,
    reached: Option<Reached>,
    window: &mut Window,
    cx: &mut App,
) -> impl IntoElement + use<> {
    let kept = window.use_keyed_state(id.clone(), cx, |window, cx| Kept::new(window, cx));
    if kept.read(cx).text != text {
        kept.update(cx, |kept, cx| kept.set(text, diff, cx));
    }
    let kept = kept.read(cx);
    let (rows, list_state, selection, frame) = (
        kept.rows.clone(),
        kept.list.clone(),
        kept.selection.clone(),
        kept.frame.clone(),
    );
    let scrolls = kept.scrolls;
    let items = list_state.item_count();
    // Lines of the text, not the rows a long one is drawn in.
    let lines = rows.iter().filter(|r| !r.joins).count();
    let end = if diff {
        "End of the change"
    } else {
        "End of the log"
    };
    let c = theme::colors(cx);
    let colors = Colors {
        header: c.raised,
        hunk: c.accent.opacity(0.12),
        added: c.ansi[2].opacity(0.18),
        removed: c.ansi[1].opacity(0.18),
        warning: c.blocked.opacity(0.35),
        mark: c.blocked.opacity(0.35),
        selection: gpui_base::Theme::global(cx).tokens.colors.selection,
    };
    let child = if scrolls {
        let (rows, frame, reached) = (rows.clone(), frame.clone(), reached.clone());
        let height = window.viewport_size().height * BOX_SHARE;
        div()
            .w_full()
            .h(height)
            .child(
                list(list_state.clone(), move |number, _, cx| {
                    if number < rows.len() {
                        row_element(number, &rows, &frame, colors)
                    } else {
                        end_row(end, &frame, reached.clone(), cx)
                    }
                })
                .size_full(),
            )
            .into_any_element()
    } else {
        v_flex()
            .w_full()
            .children((0..rows.len()).map(|n| row_element(n, &rows, &frame, colors)))
            .children((items > rows.len()).then(|| end_row(end, &frame, reached, cx)))
            .into_any_element()
    };
    let surface = Surface {
        id: (id, "surface").into(),
        child,
        rows,
        scrolls: scrolls.then(|| list_state.clone()),
        selection,
        frame: frame.clone(),
    };
    let wheel = list_state.clone();
    let boxed = div()
        .relative()
        .flex_none()
        .w_full()
        .py(tokens::space::S)
        .rounded(tokens::radius::M)
        .border_1()
        .border_color(c.border)
        .bg(c.background)
        .text_color(c.code_foreground)
        .mono()
        .small()
        .line_height(gpui::relative(1.6))
        .overflow_hidden()
        .cursor_text()
        .child(surface)
        .when(scrolls, |d| {
            d.child(Scrollbar::vertical(&list_state).mode(ScrollbarMode::Always))
                // The page keeps still until this box has shown its end.
                .on_scroll_wheel(move |event, _, cx| {
                    let by = event.delta.pixel_delta(px(20.)).y;
                    let at = -wheel.scroll_px_offset_for_scrollbar().y;
                    if keeps_wheel(by, at, frame.borrow().end_in_box) {
                        cx.stop_propagation();
                    }
                })
        });
    v_flex()
        .w_full()
        .gap(tokens::space::XS)
        .when(scrolls, |d| {
            d.child(div().small().text_color(c.muted).child(format!(
                "{lines} lines. Scroll inside the box to read all of it."
            )))
        })
        .child(boxed)
}

/// Fixed-width text on the theme's terminal background; long lines wrap.
#[derive(IntoElement)]
pub struct CodeBlock {
    id: ElementId,
    text: SharedString,
}

impl CodeBlock {
    pub fn new(id: impl Into<ElementId>, text: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            text: text.into(),
        }
    }
}

impl RenderOnce for CodeBlock {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        block(self.id, self.text, false, None, window, cx)
    }
}

/// A unified diff, all of it. Added and removed lines keep their `+` and `-`,
/// so the colour is not the only sign.
#[derive(IntoElement)]
pub struct DiffView {
    id: ElementId,
    text: SharedString,
    reached: Option<Reached>,
}

impl DiffView {
    pub fn new(id: impl Into<ElementId>, text: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            text: text.into(),
            reached: None,
        }
    }

    /// Called once the last row has been wholly on screen.
    pub fn on_end(mut self, reached: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.reached = Some(Rc::new(reached));
        self
    }
}

impl RenderOnce for DiffView {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        block(self.id, self.text, true, self.reached, window, cx)
    }
}

#[cfg(test)]
#[path = "code/tests.rs"]
mod tests;
