//! Components: `gpui-base` gives behaviour, focus and keyboard use; these give
//! the look.

mod button;
mod code;
mod data;
mod feedback;
mod field;
mod layout;

pub use button::{Button, ButtonKind, ControlSize};
pub use code::{CodeBlock, DiffView};
pub use data::{Badge, Card, KeyValue, ListRow, RightToLeftTag, Status, StatusBadge};
pub(crate) use feedback::DIALOG;
pub use feedback::{Dialog, EmptyState, ErrorNote, Spinner};
pub use field::{Switch, Tabs, TextArea, TextInput};
pub use layout::{Icon, Logo, PageHeader, ScrollArea, Sidebar};
