//! What the app itself remembers, in its data folder.

use std::{
    io,
    path::{Path, PathBuf},
};

use factory_ui::{brand, theme::Choice};
use serde_json::{Map, Value};

/// `FACTORY_APP_DATA`, or the system's place for an app's data.
pub fn folder() -> PathBuf {
    let var = |name| std::env::var_os(name).filter(|v| !v.is_empty());
    if let Some(set) = var("FACTORY_APP_DATA") {
        return set.into();
    }
    let home = PathBuf::from(var("HOME").unwrap_or_default());
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else if cfg!(windows) {
        var("APPDATA").map_or(home, PathBuf::from)
    } else {
        var("XDG_CONFIG_HOME").map_or_else(|| home.join(".config"), PathBuf::from)
    };
    base.join(brand::BUNDLE_ID)
}

const FILE: &str = "settings.json";

/// What the file holds; nothing if there is none. A file that is there and is
/// not a JSON object is an error: it is the person's to repair, not ours to
/// replace.
fn read(folder: &Path) -> io::Result<Map<String, Value>> {
    let path = folder.join(FILE);
    let damaged = |why: String| io::Error::other(format!("{} {why}", path.display()));
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| damaged(format!("is damaged: {e}"))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(damaged(format!("cannot be read: {e}"))),
    }
}

/// The chosen theme, and what is wrong with the file if it could not be read.
pub fn theme(folder: &Path) -> (Choice, Option<String>) {
    match read(folder) {
        Ok(mut all) => {
            let theme = all.remove("theme").unwrap_or_default();
            (serde_json::from_value(theme).unwrap_or_default(), None)
        }
        Err(error) => (Choice::default(), Some(error.to_string())),
    }
}

/// Keys this version does not know stay in the file. Written beside it first
/// and then moved over it, so the file is never half there.
pub fn save_theme(folder: &Path, choice: &Choice) -> io::Result<()> {
    let mut all = read(folder)?;
    all.insert("theme".to_owned(), serde_json::to_value(choice)?);
    std::fs::create_dir_all(folder)?;
    let new = folder.join(format!("{FILE}.{}.new", std::process::id()));
    std::fs::write(&new, format!("{:#}\n", Value::Object(all)))?;
    std::fs::rename(&new, folder.join(FILE))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_damaged_file_is_reported_and_left_alone() {
        let folder = std::env::temp_dir().join(format!("factory-settings-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join(FILE);

        let choice = Choice {
            follow_system: false,
            ..Default::default()
        };
        std::fs::write(&file, "{\"other\": 1}").unwrap();
        save_theme(&folder, &choice).unwrap();
        let saved = std::fs::read_to_string(&file).unwrap();
        assert!(saved.contains("\"other\": 1"), "{saved}");
        assert!(theme(&folder) == (choice.clone(), None));

        std::fs::write(&file, "{\"theme\": ").unwrap();
        assert!(theme(&folder).1.unwrap().contains("is damaged"));
        assert!(save_theme(&folder, &choice).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{\"theme\": ");
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
