//! Icons, the brand mark and fonts, built into the program.

use std::borrow::Cow;

use gpui::{App, AssetSource, SharedString};

macro_rules! icons {
    ($($variant:ident = $file:literal),* $(,)?) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub enum IconName {
            $($variant),*
        }

        impl IconName {
            pub const ALL: &[IconName] = &[$(IconName::$variant),*];

            pub fn path(self) -> &'static str {
                match self {
                    $(IconName::$variant => concat!("icons/", $file, ".svg")),*
                }
            }
        }

        fn icon_bytes(path: &str) -> Option<&'static [u8]> {
            match path {
                $(concat!("icons/", $file, ".svg") => {
                    Some(include_bytes!(concat!("../assets/icons/", $file, ".svg")))
                })*
                _ => None,
            }
        }
    };
}

icons!(
    Alert = "triangle-alert",
    Back = "chevron-left",
    Cancelled = "ban",
    Check = "check",
    Clock = "clock",
    Close = "x",
    File = "file-text",
    Plus = "plus",
    Runs = "layers",
    Settings = "settings",
    Spinner = "spinner",
    Approve = "circle-check",
    Plug = "plug",
);

/// Give to `Application::with_assets`.
pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> gpui::Result<Option<Cow<'static, [u8]>>> {
        let bytes: Option<&'static [u8]> = if path == crate::brand::LOGO {
            Some(include_bytes!("../assets/brand/mark.svg"))
        } else {
            icon_bytes(path)
        };
        Ok(bytes.map(Cow::Borrowed))
    }

    fn list(&self, _: &str) -> gpui::Result<Vec<SharedString>> {
        Ok(Vec::new())
    }
}

pub(crate) fn load_fonts(cx: &App) {
    let fonts = vec![
        Cow::Borrowed(include_bytes!("../assets/fonts/Geist.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/JetBrainsMono-Variable.ttf").as_slice()),
    ];
    // The system's fonts stand in if these cannot be read.
    if let Err(error) = cx.text_system().add_fonts(fonts) {
        eprintln!("bundled fonts not loaded: {error}");
    }
}
