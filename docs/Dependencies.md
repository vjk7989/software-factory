# Dependencies

Direct dependencies only; the lockfiles hold the rest. Rule: [[Architecture record]], entry 18. Check: `npm run deps:check` in `app/`.

| Name | Version | Why we need it | Checked | Date |
|---|---|---|---|---|
| react, react-dom | see `package.json` | The temporary test page. Goes away with it | Official registry, signature, no known problem, over 7 days old | 2026-12-26 |
| vite, @vitejs/plugin-react | see `package.json` | Builds the temporary test page | Same | 2026-12-26 |
| typescript | see `package.json` | Type checking only; Node runs the files itself | Same | 2026-12-26 |
| @types/node, @types/react, @types/react-dom | see `package.json` | Types for the above | Same | 2026-12-26 |
| gpui-pre, gpui-pre-platform (Rust) | 0.3.8 | Desktop app: the interface library and its window backends | crates.io, over 7 days old, no high report | 2026-12-26 |
| gpui-base (Rust) | 0.7.1, copied into `app/desktop/vendor` | Desktop app: the component kit (behaviour, focus, keyboard) | Copy of the owner's h0x vendor folder; not compared with a registry | 2026-12-26 |
| serde, serde_json (Rust) | 1.0.230 and 1.0.157, see `app/desktop/Cargo.lock` | Desktop app: reads theme files and the theme setting | crates.io, over 7 days old, no high report | 2026-12-26 |
| image (Rust) | 0.25.10 | Desktop app: saves screenshots as PNG, only with the `shots` feature (also `gpui-pre-macos` 0.3.8, the copy in `vendor`) | crates.io, already in the lockfile, over 7 days old | 2026-12-26 |
| futures (Rust) | 0.3.34, see `app/desktop/Cargo.lock` | Desktop app: passes the service's events from their thread to the window | crates.io, already in the lockfile, over 7 days old, no high report | 2026-12-26 |
| chrono (Rust) | 0.4.45, see `app/desktop/Cargo.lock` | Desktop app: shows times in the computer's own time zone | crates.io, already in the lockfile, over 7 days old, no high report; marked unmaintained (RUSTSEC-2026-0543) | 2026-12-26 |

First run, 2026-12-26: five npm packages were under 7 days old and were moved to older versions. The Rust trial had four withdrawn crates and one that was too new, with no known attack; being replaced.

Accepted notes: several Rust crates that come with the interface library are marked "unmaintained" (among them `ttf-parser`, `rustybuzz`, `chrono`, `paste`). No attack is known.

## Command-line tools
Installed 2026-12-26 with the owner's yes. Each at least 7 days old, no open high or critical report for the exact version.

| Name | Version | Where | How it was checked |
|---|---|---|---|
| Codex | 0.179.0 | `run/factory/.data/tools/codex`, 368 MB | npm signature and build attestation; publisher `openai` |
| OpenCode | 2.6.4 | `run/factory/.data/tools/opencode`, 225 MB | Same; repository `anomalyco/opencode`. Install script not run; we start its macOS program directly |
| Pi | 1.10.0 | `run/factory/.data/tools/pi`, 164 MB | Same; repository `earendil-works/pi`. One low and two moderate reports in parts it uses, fixed in 1.12.0: update once that is 7 days old |
| Colima | 0.10.3 | `run/docker` | Maker's release, published SHA-256 |
| Lima | 2.3.1 | `run/docker` | Same |
| Docker Compose | 5.8.1 | `run/docker` | Same |
| Docker Buildx | 0.39.1 | `run/docker` | Same, plus Docker Inc's own signature |
| Docker command line | 29.10.2 | `run/docker` | Homebrew's build, against Homebrew's published SHA-256. Docker publishes no checksum for its own Mac file |

Homebrew itself was not used: on this Mac it belongs to another user account. Docker tools together: 248 MB.

## GitHub Actions
Pinned by full commit, so a moved tag cannot change what runs. All four are GitHub's own.

| Name | Version | Commit |
|---|---|---|
| actions/checkout | 7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| actions/setup-node | 7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| actions/cache | 6.1.0 | `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` |
| actions/upload-artifact | 7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
