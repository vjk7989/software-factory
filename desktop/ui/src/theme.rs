//! Theme files, the theme in use and how one is chosen.
//!
//! The format is the HyperOx theme JSON, so those files load unchanged. A
//! colour a file does not name is worked out from its terminal palette the way
//! HyperOx does it; what cannot be worked out comes from the built-in theme of
//! the same appearance.

use std::path::Path;

use gpui::{App, Global, Hsla, Rgba, WindowAppearance};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::brand;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Appearance {
    Light,
    Dark,
}

impl From<WindowAppearance> for Appearance {
    fn from(value: WindowAppearance) -> Self {
        match value {
            WindowAppearance::Light | WindowAppearance::VibrantLight => Self::Light,
            _ => Self::Dark,
        }
    }
}

macro_rules! colors {
    ($($(#[$doc:meta])* $name:ident),* $(,)?) => {
        /// Every colour a component may use, by the name theme files use.
        #[derive(Clone, Copy, Debug, Default, PartialEq)]
        pub struct Colors {
            $($(#[$doc])* pub $name: Hsla,)*
            pub ansi: [Hsla; 16],
        }

        impl Colors {
            pub const KEYS: &[&str] = &[$(stringify!($name)),*];

            fn set(&mut self, key: &str, value: Hsla) {
                match key {
                    $(stringify!($name) => self.$name = value,)*
                    _ => {}
                }
            }
        }
    };
}

colors!(
    /// Behind code and diffs.
    background,
    /// Code and diff text: the file's top-level `foreground`.
    code_foreground,
    foreground,
    surface,
    canvas,
    chrome,
    popover,
    raised,
    hover,
    selected,
    border,
    input,
    muted,
    dim,
    accent,
    accent_foreground,
    solid,
    solid_foreground,
    ring,
    selection,
    cursor,
    working,
    blocked,
    done,
    idle,
    unknown,
);

#[derive(Clone, Debug)]
pub struct Theme {
    /// The file name without `.json`; what a setting stores.
    pub id: String,
    pub name: String,
    pub appearance: Appearance,
    pub colors: Colors,
    /// The file as read, so keys we do not know are written back.
    raw: Map<String, Value>,
}

impl Theme {
    /// The theme file's text. Version 2's editor saves this.
    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(&self.raw).unwrap_or_default() + "\n"
    }

    /// Reads a theme file. An error names the file and the key at fault.
    pub fn parse(id: &str, text: &str) -> Result<Self, String> {
        Self::parse_over(id, text, builtin_base)
    }

    fn parse_over(
        id: &str,
        text: &str,
        base: impl Fn(Appearance) -> Colors,
    ) -> Result<Self, String> {
        let fail = |what: String| format!("{id}.json: {what}");
        let raw: Map<String, Value> = serde_json::from_str(text.trim_start_matches('\u{feff}'))
            .map_err(|e| fail(e.to_string()))?;
        let color = |key: &str, value: &Value| {
            value
                .as_str()
                .and_then(parse_color)
                .ok_or_else(|| fail(format!("{key}: {value} is not #rgb, #rrggbb or #rrggbbaa")))
        };

        let mut top = [None; 4];
        for (slot, key) in top
            .iter_mut()
            .zip(["background", "foreground", "selection", "cursor"])
        {
            *slot = raw.get(key).map(|v| color(key, v)).transpose()?;
        }
        let [background, foreground, selection, cursor] = top;
        let ansi = match raw.get("ansi") {
            None => None,
            Some(value) => {
                let list = value
                    .as_array()
                    .filter(|a| a.len() == 16)
                    .ok_or_else(|| fail("ansi: needs a list of 16 colours".into()))?;
                let mut ansi = [Hsla::default(); 16];
                for (i, value) in list.iter().enumerate() {
                    ansi[i] = color(&format!("ansi[{i}]"), value)?;
                }
                Some(ansi)
            }
        };
        let mut named = Vec::new();
        if let Some(value) = raw.get("colors") {
            let object = value
                .as_object()
                .ok_or_else(|| fail("colors: needs an object".into()))?;
            for (key, value) in object {
                named.push((key.as_str(), color(&format!("colors.{key}"), value)?));
            }
        }

        let appearance = match raw.get("appearance").and_then(Value::as_str) {
            Some("light") => Appearance::Light,
            Some("dark") => Appearance::Dark,
            Some(other) => return Err(fail(format!("appearance: {other:?} is not light or dark"))),
            None => {
                let ground = named.iter().find(|(k, _)| *k == "surface").map(|(_, c)| *c);
                match background.or(ground) {
                    Some(c) if luminance(c.into()) > 0.2 => Appearance::Light,
                    _ => Appearance::Dark,
                }
            }
        };

        let mut colors = base(appearance);
        if let Some(ansi) = ansi {
            colors.ansi = ansi;
        }
        if let Some(background) = background {
            derive(&mut colors, appearance, background, ansi);
        }
        for (slot, value) in [
            (&mut colors.background, background),
            (&mut colors.code_foreground, foreground),
            (&mut colors.selection, selection),
            (&mut colors.cursor, cursor.or(foreground)),
        ] {
            if let Some(value) = value {
                *slot = value;
            }
        }
        for (key, value) in named {
            colors.set(key, value);
        }

        let name = raw
            .get("name")
            .and_then(Value::as_str)
            .map_or_else(|| title(id), str::to_owned);
        Ok(Self {
            id: id.into(),
            name,
            appearance,
            colors,
            raw,
        })
    }
}

/// HyperOx's panel colours around a terminal palette.
fn derive(c: &mut Colors, appearance: Appearance, bg: Hsla, ansi: Option<[Hsla; 16]>) {
    let light = appearance == Appearance::Light;
    let white = hex(0xffffffff);
    let black = hex(0x000000ff);
    let fg = hex(if light { 0x1b1b1eff } else { 0xeeeeefff });
    c.foreground = fg;
    c.surface = bg;
    if light {
        let warm = hex(0xe8e8e2ff);
        c.popover = bg;
        c.raised = mix(bg, black, 0.035);
        c.hover = hex(0x0000000c);
        c.selected = hex(0x00000012);
        c.border = hex(0x00000017);
        c.input = hex(0x00000026);
        c.canvas = mix(bg, warm, 0.2);
        c.chrome = mix(bg, warm, 0.6);
    } else {
        c.popover = mix(bg, white, 0.06);
        c.raised = mix(bg, white, 0.09);
        c.hover = hex(0xffffff0e);
        c.selected = hex(0xffffff17);
        c.border = hex(0xffffff18);
        c.input = hex(0xffffff24);
        c.canvas = mix(bg, black, 0.16);
        c.chrome = mix(bg, black, 0.32);
    }
    c.muted = mix(bg, fg, if light { 0.66 } else { 0.6 });
    c.dim = mix(bg, fg, if light { 0.46 } else { 0.38 });
    c.solid = fg;
    c.solid_foreground = if light { white } else { mix(bg, black, 0.28) };
    c.ring = mix(bg, fg, 0.7);
    c.idle = mix(bg, fg, 0.38);
    c.unknown = c.idle;
    c.accent_foreground = bg;
    if let Some(ansi) = ansi {
        c.accent = ansi[4];
        c.working = ansi[3];
        c.blocked = ansi[1];
        c.done = ansi[4];
    }
}

fn parse_color(text: &str) -> Option<Hsla> {
    let digits = text.strip_prefix('#')?;
    if !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let n = u32::from_str_radix(digits, 16).ok()?;
    match digits.len() {
        3 => {
            let wide = |shift: u32| ((n >> shift) & 0xf) * 0x11;
            Some(hex((wide(8) << 24)
                | (wide(4) << 16)
                | (wide(0) << 8)
                | 0xff))
        }
        6 => Some(hex((n << 8) | 0xff)),
        8 => Some(hex(n)),
        _ => None,
    }
}

/// `0xrrggbbaa`.
fn hex(n: u32) -> Hsla {
    gpui::rgba(n).into()
}

fn mix(a: Hsla, b: Hsla, t: f32) -> Hsla {
    let (a, b) = (Rgba::from(a), Rgba::from(b));
    let blend = |x: f32, y: f32| x * (1.0 - t) + y * t;
    Rgba {
        r: blend(a.r, b.r),
        g: blend(a.g, b.g),
        b: blend(a.b, b.b),
        a: 1.0,
    }
    .into()
}

/// Relative luminance, as WCAG defines it.
fn luminance(c: Rgba) -> f32 {
    let linear = |v: f32| {
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
}

/// A theme file is a short list of colours; anything larger, or a pipe or a
/// device under that name, is not read.
const THEME_BYTES: u64 = 1 << 20;

fn read_theme(path: &Path) -> std::io::Result<String> {
    use std::io::{Error, Read as _};
    // Asked before opening: opening a pipe would wait for its writer.
    if !std::fs::metadata(path)?.is_file() {
        return Err(Error::other("not a regular file"));
    }
    let mut text = String::new();
    std::fs::File::open(path)?
        .take(THEME_BYTES + 1)
        .read_to_string(&mut text)?;
    if text.len() as u64 > THEME_BYTES {
        return Err(Error::other("larger than 1 MB"));
    }
    Ok(text)
}

/// WCAG contrast of `text` on an opaque `ground`; a see-through `text` is
/// first laid over the ground.
pub fn contrast(text: Hsla, ground: Hsla) -> f32 {
    let (text, under) = (Rgba::from(text), Rgba::from(ground));
    let over = |t: f32, u: f32| t * text.a + u * (1.0 - text.a);
    let seen = Rgba {
        r: over(text.r, under.r),
        g: over(text.g, under.g),
        b: over(text.b, under.b),
        a: 1.0,
    };
    let (a, b) = (luminance(seen), luminance(under));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

/// `atom-one-dark` to `Atom One Dark`.
fn title(id: &str) -> String {
    id.split('-')
        .map(|word| {
            let mut letters = word.chars();
            letters
                .next()
                .map(|c| c.to_uppercase().chain(letters).collect())
                .unwrap_or(String::new())
        })
        .collect::<Vec<_>>()
        .join(" ")
}

const DARK: &str = include_str!("../themes/factory-dark.json");
const LIGHT: &str = include_str!("../themes/factory-light.json");

/// What a missing colour falls back to. The two files name every key, so
/// they are read over nothing.
fn builtin_base(appearance: Appearance) -> Colors {
    let (id, text) = match appearance {
        Appearance::Dark => (brand::DEFAULT_DARK_THEME, DARK),
        Appearance::Light => (brand::DEFAULT_LIGHT_THEME, LIGHT),
    };
    Theme::parse_over(id, text, |_| Colors::default())
        .expect("a built-in theme does not load")
        .colors
}

macro_rules! shipped {
    ($($id:literal),*) => { [$(($id, include_str!(concat!("../themes/", $id, ".json")))),*] };
}

/// Ours first, then the HyperOx set.
pub fn shipped_files() -> impl Iterator<Item = (&'static str, &'static str)> {
    [
        (brand::DEFAULT_DARK_THEME, DARK),
        (brand::DEFAULT_LIGHT_THEME, LIGHT),
    ]
    .into_iter()
    .chain(shipped!(
        "amber-minimal",
        "atom-one-dark",
        "candyland",
        "claymorphism",
        "darkmatter",
        "neo-brutalism",
        "phosphor",
        "sodium",
        "soft-pop",
        "voltage",
        "win98"
    ))
}

/// The themes that can be chosen.
#[derive(Clone)]
pub struct Library {
    themes: Vec<Theme>,
    shipped: usize,
}

impl Library {
    pub fn shipped() -> Self {
        let themes: Vec<_> = shipped_files()
            .map(|(id, text)| Theme::parse(id, text).expect("a shipped theme does not load"))
            .collect();
        Self {
            shipped: themes.len(),
            themes,
        }
    }

    /// Adds the user's `*.json` themes and returns what was wrong with the
    /// ones left out. A file cannot replace a shipped theme.
    pub fn load_folder(&mut self, folder: &Path) -> Vec<String> {
        self.themes.truncate(self.shipped);
        let Ok(entries) = std::fs::read_dir(folder) else {
            return Vec::new();
        };
        let mut files: Vec<_> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "json"))
            .collect();
        files.sort();

        let mut errors = Vec::new();
        for path in files {
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if self.themes[..self.shipped].iter().any(|t| t.id == id) {
                errors.push(format!("{id}.json: that name belongs to a built-in theme"));
                continue;
            }
            match read_theme(&path)
                .map_err(|e| format!("{id}.json: {e}"))
                .and_then(|text| Theme::parse(id, &text))
            {
                Ok(theme) => self.themes.push(theme),
                Err(error) => errors.push(error),
            }
        }
        errors
    }

    pub fn all(&self) -> &[Theme] {
        &self.themes
    }

    pub fn get(&self, id: &str) -> Option<&Theme> {
        self.themes.iter().find(|t| t.id == id)
    }

    /// The theme a setting asks for; the default of the wanted appearance if
    /// the chosen one is gone.
    pub fn pick(&self, choice: &Choice, system: Appearance) -> &Theme {
        let (id, appearance) = match (choice.follow_system, system) {
            (false, _) => (&choice.fixed, system),
            (true, Appearance::Light) => (&choice.light, Appearance::Light),
            (true, Appearance::Dark) => (&choice.dark, Appearance::Dark),
        };
        let default = match appearance {
            Appearance::Light => brand::DEFAULT_LIGHT_THEME,
            Appearance::Dark => brand::DEFAULT_DARK_THEME,
        };
        self.get(id)
            .or_else(|| self.get(default))
            .unwrap_or(&self.themes[0])
    }
}

/// The theme setting.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Choice {
    pub follow_system: bool,
    pub fixed: String,
    pub light: String,
    pub dark: String,
}

impl Default for Choice {
    fn default() -> Self {
        Self {
            follow_system: true,
            fixed: brand::DEFAULT_DARK_THEME.into(),
            light: brand::DEFAULT_LIGHT_THEME.into(),
            dark: brand::DEFAULT_DARK_THEME.into(),
        }
    }
}

struct Active(Colors);
impl Global for Active {}

/// The colours in use.
pub fn colors(cx: &App) -> Colors {
    cx.global::<Active>().0
}

/// Makes `theme` the one in use and redraws every window.
pub fn activate(theme: &Theme, cx: &mut App) {
    let c = theme.colors;
    cx.set_global(Active(c));
    let base = gpui_base::Theme::global_mut(cx);
    base.appearance = match theme.appearance {
        Appearance::Light => gpui_base::ThemeAppearance::Light,
        Appearance::Dark => gpui_base::ThemeAppearance::Dark,
    };
    // Inputs, scrollbars and text selection are drawn by gpui-base from these.
    let t = &mut base.tokens.colors;
    t.background = c.canvas;
    t.foreground = c.foreground;
    t.surface = c.surface;
    t.surface_foreground = c.foreground;
    t.primary = c.accent;
    t.primary_foreground = c.accent_foreground;
    t.muted = c.raised;
    t.muted_foreground = c.muted;
    t.accent = c.hover;
    t.accent_foreground = c.foreground;
    t.destructive = c.blocked;
    t.border = c.border;
    t.input = c.input;
    t.ring = c.ring;
    t.selection = c.selection.opacity(0.6);
    cx.refresh_windows();
}

#[cfg(test)]
mod tests;
