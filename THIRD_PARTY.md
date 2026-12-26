# Code taken from other projects

For the owner's lawyer. Every entry names the file here, where it came from, its licence and what we changed.

| Our file | From | Licence | What we changed |
|---|---|---|---|
| src/engine/sandbox.ts | Mastra (`repos/mastra`), packages/core/src/workspace/sandbox/native-sandbox/seatbelt.ts | Apache-2.0 (licenses/Apache-2.0-mastra.txt) | Rewritten smaller around the same Seatbelt profile: no Keychain or trust services, no shared temp writes, writable roots cannot be moved or removed, network always denied, no shell, no configuration options, no profile marker |
| desktop/vendor/gpui-kit (crate `gpui-base` and its workspace manifest) | the user's h0x app (`h0x/app/vendor/gpui-kit`), from longbridge/gpui-kit at 1ccf011 | Apache-2.0 (desktop/vendor/gpui-kit/LICENSE-APACHE) | Only `crates/base` copied; workspace manifest lists only it and drops the `rquickjs` patch. Patches already in h0x are marked `HyperOx:` / `HERDR:` |
| desktop/vendor/gpui-pre | h0x app (`vendor/gpui-pre`), a snapshot of Zed's `gpui` 0.3.8 | Apache-2.0 (desktop/vendor/gpui-pre/LICENSE-APACHE) | Copied unchanged from h0x, which had patched it (marked `HERDR:`) |
| desktop/vendor/gpui-pre-apple | h0x app (`vendor/gpui-pre-apple`), a snapshot of Zed's `gpui_apple` 0.3.8 | Apache-2.0 (desktop/vendor/gpui-pre-apple/LICENSE-APACHE) | Copied unchanged from h0x, which had patched it (marked `HERDR:`) |
| desktop/vendor/gpui-pre-macos | h0x app (`vendor/gpui-pre-macos`), a snapshot of Zed's `gpui_macos` 0.3.8 | Apache-2.0 (desktop/vendor/gpui-pre-macos/LICENSE-APACHE) | Copied unchanged from h0x, which had patched it (marked `HERDR:`) so an idle window stops waking every vsync |
| desktop/vendor/gpui-pre-wgpu | h0x app (`vendor/gpui-pre-wgpu`), a snapshot of Zed's `gpui_wgpu` 0.3.8 | Apache-2.0 (desktop/vendor/gpui-pre-wgpu/LICENSE-APACHE); test fonts SIL OFL 1.1 (test-assets/OFL.txt) | Copied unchanged from h0x, which had patched it (marked `HERDR:`) |
| desktop/vendor/gpui-pre-windows | h0x app (`vendor/gpui-pre-windows`), a snapshot of Zed's `gpui_windows` 0.3.8 | Apache-2.0 (desktop/vendor/gpui-pre-windows/LICENSE-APACHE) | Copied unchanged from h0x, which had patched it (marked `HERDR:` or `HyperOx:`) |
| desktop/vendor/LICENSE.h0x-app, desktop/vendor/NOTICE.h0x-app | h0x app (`LICENSE`, `NOTICE`) | Apache-2.0 | Copied unchanged, renamed |
| desktop/ui/themes/ (amber-minimal, atom-one-dark, candyland, claymorphism, darkmatter, neo-brutalism, phosphor, sodium, soft-pop, voltage, win98) | h0x app, `defaults/themes` | Apache-2.0 (desktop/ui/themes/LICENSE-Apache-2.0, NOTICE) | Copied unchanged. `factory-dark.json` and `factory-light.json` beside them are ours |
| desktop/ui/src/theme.rs, function `derive` | h0x app, `src/settings.rs` (`resolve`) | Apache-2.0 (desktop/ui/themes/LICENSE-Apache-2.0) | Rewritten on GPUI colours; the same mixing rules for colours a theme file does not name |
| desktop/ui/assets/brand/ | h0x app, `assets/icons` (icon.icns, icon.ico, icon.png) and `defaults/mods/workspace-chrome/hyperox-mark.svg` (mark.svg) | The owner's own HyperOx brand | Renamed only |
| desktop/ui/assets/icons/ (all but triangle-alert.svg, plug.svg and ban.svg, which are ours) | Lucide, by way of h0x app `defaults/mods/workspace-chrome` | ISC and MIT (desktop/ui/assets/icons/LICENSE-Lucide.txt) | Copied unchanged |
| desktop/ui/assets/fonts/Geist.ttf | Geist, vercel/geist-font, by way of h0x app `assets/fonts` | SIL OFL 1.1 (desktop/ui/assets/fonts/OFL-Geist.txt) | Copied unchanged |
| desktop/ui/assets/fonts/JetBrainsMono-Variable.ttf | JetBrains Mono, by way of h0x app `assets/fonts` | SIL OFL 1.1 (desktop/ui/assets/fonts/OFL-JetBrainsMono.txt) | Copied unchanged |
