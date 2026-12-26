# Desktop app: design system and first window

The desktop app is the only front end (macOS, Windows, Linux). It is a client of the service in `../src`; it holds no product rules.

## Order
**Version 1 (now):** brand file, tokens, theme loading and picking, only the components the first window uses, gallery, Runs, Run and Connections screens. **Version 2:** theme editor, import and export, web windows.

## Layers
1. `ui/` (crate `factory-ui`): brand, theme, tokens, components. Knows nothing about runs or the service.
2. `client/` (crate `factory-client`): starts the service and talks to it. No GPUI.
3. `src/` (crate `factory-desktop`): screens. **Screens use only `factory-ui` components and tokens**: no colour, font size, radius or raw pixel size in a screen file. `tests/screens.rs` fails if a screen file contains `rgb(`, `rgba(`, `hsla(`, `px(` or a `#rrggbb` string.
4. `src/bin/gallery.rs`: a window with every component in every state, with a theme picker. New components appear there first.

## Brand (`ui/src/brand.rs`, one file)
Name ("HyperOx Factory"), short name, bundle id, logo and icon file, default theme names, website. Nothing else in the code spells the name. White-labelling means changing this file and `ui/assets/brand/`. The Licences page lists `THIRD_PARTY.md` and cannot be switched off.

## Theme
- File format: the HyperOx theme JSON (`background, foreground, selection, cursor, ansi[16], colors{...}`), so those themes load unchanged. Our own optional extra keys: `name`, `appearance` (`"light"` or `"dark"`; missing means judged from the background's lightness).
- Built in: one dark and one light, plus the HyperOx set. The user's own live in `<app data>/themes/*.json`. Built-in ones are never overwritten; editing one makes a copy.
- Setting: follow the system, or a fixed theme; one choice each for light and dark. Takes effect at once, without a restart.
- Loading checks every colour (`#rgb`, `#rrggbb`, `#rrggbbaa`). A bad file gives a message naming the key and leaves the current theme in place. A colour the file does not name is first derived from the theme's own palette (`background`, `foreground`, `selection`, `cursor`, `ansi`), as HyperOx does; what cannot be derived comes from the built-in theme of the same appearance. Unknown keys are kept when saving.
- Editor (version 2): list of tokens with colour fields and a live preview, contrast warning below 4.5:1 for text on its background, then Save, Duplicate, Import, Export, Reset, Delete (own themes only).

## Tokens
- **Colour:** the theme's names. Run states map in one place: working = `working`, needs a person = `blocked`, waiting for approval = `accent`, published = `done`, queued or cancelled = `idle`. State is never shown by colour alone: always an icon or word too. Cancelled has its own icon.
- **Space:** 2, 4, 8, 12, 16, 24, 32. **Radius:** 4, 6, 10. **Control height:** 24, 28, 36.
- **Text:** 11 caption, 12 small, 13 body, 15 heading, 20 title; one interface font, one fixed-width font.
- **Motion:** 120 ms, off when the system asks for reduced motion.
- **Layout sizes** (sidebar, dialog, reading width) are named tokens too, so screens need no raw pixels.

## Components
Version 1 builds only those the first window needs; the rest come with the screen that needs them.

Button (primary, plain, quiet, danger; sizes; busy, disabled), IconButton, Input, TextArea, Checkbox, Switch, Select, Tabs, Badge, StatusBadge, Card, ListRow, Dialog, Toast, Tooltip, EmptyState, ErrorNote, Spinner, CodeBlock, DiffView, Sidebar, PageHeader, KeyValue, ScrollArea. Built on `gpui-base`, which gives behaviour, focus and keyboard use; ours give the look. Every control has a visible focus ring, works from the keyboard. Give an accessible name wherever `gpui-base` offers one; whether screen readers see it is not yet tested.

## First window
Sidebar (brand, Runs, Connections, Settings) and content.
- **Runs:** list from `GET /api/state`, kept current through `GET /api/events`; new request dialog (title, description).
- **Run:** state and reason, stages, check results with their logs, review, changed files and diff, event list; the actions the service allows in that state. Approve shows the exact commit and asks to confirm.
- **Connections:** the tools with path, version, sign-in, billing and notes; choose a tool; save or delete a key (never shown again); install (asks first) and sign in.
- **Settings:** theme; About with licences.
- **What an agent wrote is shown as it is:** no ligatures; characters that can mislead (bidirectional controls, zero width) are written out as `\u{202E}`; diffs and logs can be selected and copied. A line with right-to-left letters is marked. In names and titles, line breaks and tabs are written out too. A row is clipped to its own height.
- **The whole change is shown.** A diff is never shortened by the app: only the rows on screen are drawn, and a long line becomes several rows that copy as one. Where the service cut the diff, Changes and the approve question both say so and name the branch. A scrolling box says how many lines it has and ends in the app's own "End of the change" row; the page does not take over the wheel until that row has been drawn, and approving before it was on screen says so without blocking.
- **Times** are in the computer's time zone, with the date only when it is not today.
- Empty, loading, service stopped and error states exist for every screen.

## Service
The app starts the service itself (`node src/main.ts`, `PORT=0`, `FACTORY_PARENT=1`, a short environment), reads the first stdout line for address and token, keeps the token in memory only, and sends it as `Authorization: Bearer`. When the service stops, the window says so and offers to start it again. Closing the app closes the service's stdin, which stops it. For development, `FACTORY_SERVICE_DIR` and `FACTORY_CONFIG` say where the service and config are.

The packaged app must bring its own Node: an app started from Finder has a short PATH. Until packaging exists, `FACTORY_NODE` or the first `node` found in PATH, `/opt/homebrew/bin` or `/usr/local/bin` is used, and the version must be 26 or newer.

## Web windows (version 2)
Paperclip and Huly each open in their own window, run by a helper program with `wry` (architecture entry 20). It may only go to the address it was started for; other sites open in the system browser, except sign-in addresses listed in the config. Each has its own storage folder inside the app's data.
