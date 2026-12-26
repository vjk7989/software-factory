//! Sizes. Screens use these instead of numbers.

use std::{sync::Arc, time::Duration};

use gpui::{FontFeatures, Pixels, Styled, px};

pub mod space {
    use gpui::{Pixels, px};
    pub const XXS: Pixels = px(2.);
    pub const XS: Pixels = px(4.);
    pub const S: Pixels = px(8.);
    pub const M: Pixels = px(12.);
    pub const L: Pixels = px(16.);
    pub const XL: Pixels = px(24.);
    pub const XXL: Pixels = px(32.);
}

pub mod radius {
    use gpui::{Pixels, px};
    pub const S: Pixels = px(4.);
    pub const M: Pixels = px(6.);
    pub const L: Pixels = px(10.);
}

pub mod control {
    use gpui::{Pixels, px};
    pub const S: Pixels = px(24.);
    pub const M: Pixels = px(28.);
    pub const L: Pixels = px(36.);
}

pub mod layout {
    use gpui::{Pixels, px};
    pub const WINDOW_WIDTH: Pixels = px(1100.);
    pub const WINDOW_HEIGHT: Pixels = px(760.);
    pub const SIDEBAR: Pixels = px(200.);
    pub const DIALOG: Pixels = px(540.);
    /// Widest a column of text or a form gets.
    pub const READING: Pixels = px(760.);
    pub const LABEL: Pixels = px(120.);
    pub const TEXT_AREA: Pixels = px(96.);
}

pub mod icon {
    use gpui::{Pixels, px};
    pub const S: Pixels = px(14.);
    pub const M: Pixels = px(16.);
    pub const L: Pixels = px(32.);
}

pub const FONT_UI: &str = "Geist";
pub const FONT_MONO: &str = "JetBrains Mono";
/// One turn of a spinner.
pub const SPIN: Duration = Duration::from_millis(900);

const CAPTION: Pixels = px(11.);
const SMALL: Pixels = px(12.);
const BODY: Pixels = px(13.);
const HEADING: Pixels = px(15.);
const TITLE: Pixels = px(20.);

/// No ligatures: `===`, `->` and `+++` are drawn as the characters they are.
/// A reviewer must see what an agent wrote, in prose as much as in code.
pub(crate) fn plain_glyphs() -> FontFeatures {
    let off = ["calt", "liga", "clig", "dlig"].map(|tag| (tag.to_owned(), 0));
    FontFeatures(Arc::new(off.into()))
}

/// The five text sizes and the fixed-width face.
pub trait Type: Styled + Sized {
    fn caption(self) -> Self {
        self.text_size(CAPTION)
    }
    fn small(self) -> Self {
        self.text_size(SMALL)
    }
    fn body(self) -> Self {
        self.text_size(BODY)
    }
    fn heading(self) -> Self {
        self.text_size(HEADING)
            .font_weight(gpui::FontWeight::SEMIBOLD)
    }
    fn title(self) -> Self {
        self.text_size(TITLE)
            .font_weight(gpui::FontWeight::SEMIBOLD)
    }
    fn mono(self) -> Self {
        self.font_family(FONT_MONO).font_features(plain_glyphs())
    }
}

impl<T: Styled> Type for T {}
