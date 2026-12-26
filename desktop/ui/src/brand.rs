//! Who the product is. White-labelling changes this file and `assets/brand/`.

pub const NAME: &str = "HyperOx Factory";
pub const SHORT_NAME: &str = "Factory";
pub const BUNDLE_ID: &str = "dev.hyperox.factory";
/// Empty until the product has one; screens then show no link.
pub const WEBSITE: &str = "";
/// One-colour mark, drawn in the theme's text colour.
pub const LOGO: &str = "brand/mark.svg";
/// Application icon files, under `ui/assets/`, for packaging.
pub const ICON_FILES: [&str; 3] = ["brand/icon.icns", "brand/icon.ico", "brand/icon.png"];
pub const DEFAULT_DARK_THEME: &str = "factory-dark";
pub const DEFAULT_LIGHT_THEME: &str = "factory-light";
