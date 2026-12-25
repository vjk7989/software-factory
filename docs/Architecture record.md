# Architecture record

One entry per decision. Never rewrite an accepted entry; add a new one that replaces it. Plan: [[Factory plan]].

## 1. Write our own core instead of building on Mastra's factory
**2026-12-26, accepted.** Reviewed by Fable; the main evidence checked again by hand.

- `mastracode/factory/src/factory.ts:134` imports the platform connector, which imports `@mastra/connect`. That package contains provider code under Elastic License 2.0 (`packages/connect/NOTICE.md`), which bars providing the software as a hosted service. Whether this reaches us is a lawyer's question; not using it avoids the question.
- Cards move on the outcome the agent's session reports (`src/boards/phase-outcomes.ts:8`), and the review verdict is read from the agent's text (`src/review-verdict.ts:40`). We need the opposite.
- **Cost:** we write the board, runs and engine ourselves.

## 2. Code decides every transition
**2026-12-26, accepted.** One pure function takes a run, an event and the settings, and returns the next run or a refusal. No clock, network or model inside. Agents produce evidence only. The one place a model's output counts is review: code counts blocking findings in strictly checked JSON. A clean review never replaces the human's approval.

## 3. Approval belongs to one exact commit
**2026-12-26, accepted.** Approval is refused unless the approved, built, checked and reviewed commit IDs are the same. Any rebuild clears them.

## 4. SQLite and an append-only event log, one process
**2026-12-26, accepted.** Node's built-in SQLite, HTTP server and test runner; React for the page. No Docker, queue or Postgres. The run and its event are saved in one transaction. **Replace when** more than one server must share the work (phase 6).

## 5. Agents cannot run commands or commit
**2026-12-26, accepted.** The build agent may read and edit files in its own copy of the repository. The engine makes the commits and runs the checks. This limits damage; it is not a sandbox. Checks still run repository code on the host, so only trusted repositories until phase 6.

## 6. Nothing is pushed in phase 1
**2026-12-26, accepted.** A finished run is a local branch, `factory/<run id>`. GitHub comes in phase 2, after you choose a repository and sign in.

## 7. Huly inside; Paperclip, LoopForge and Pi Roam separate
**2026-12-26, accepted, Huly fork open.** Fable advised leaving Huly out of the first part and skipping LoopForge and Pi Roam. Huly keeps its own phase because it is a stated requirement. Our app stays the one owner of run state; Huly shows it through an adapter. Paperclip and LoopForge each run agents themselves, so embedding them would give two owners.

## 8. No login for now, this computer only
**2026-12-26, accepted, temporary.** The server listens on 127.0.0.1 and refuses other hosts and origins. Sign-in is a condition for leaving phase 5.

## 9. Licences are handled by the owner's lawyer
**2026-12-26, accepted.** The owner said their lawyer will settle all licences. Licence terms no longer rule out an option here; we list what each product uses so the lawyer can act. Entry 1 still stands on its other reason: in Mastra's factory the agent reports the outcome that moves a card, and our rules must be deterministic. Until terms are agreed, we copy no code from another product into `app/`.

## 10. Warp's open-source parts: use the format and examples, not a runtime
**2026-12-26, accepted.** Warp's factory server is not among its public repositories.

| Repository | Licence | What it is | Use for us |
|---|---|---|---|
| open-factory-spec | MIT | File format for describing a factory | Import and export in phase 5 |
| warp-factory-examples | MIT | Ready-made factory definitions | Starting templates in phase 5 |
| factory-components | None found | Warp's own core blueprint and workers | Ideas for stages; needs permission to copy |
| oz-for-oss | MIT | GitHub automation: triage, specs, PRs, reviews | Reference for phase 2; its agents run on Warp's servers |
| oz-agent-worker | MIT | Runs agent tasks on your machines | None; needs a Warp key and connection |
| oz-workspace | Apache-2.0 | Sample app: agent chat rooms and a task board | Reference for phase 3; agents need a Warp key |
| warp | AGPL-3.0, UI parts MIT | The terminal app | None now |

In Warp's core blueprint the routes are sentences ("when: the cause or scope is not yet known") that an agent interprets. Ours are code, so an imported route needs a rule written for it.

## 11. Warp removed
**2026-12-26, accepted.** Replaces entry 10. The owner asked for Warp to be removed completely. No Warp code, format, templates or instructions go into the product or the plan. `app/` never contained any.

## 12. Reuse parts around our own core
**2026-12-26, proposed.** Take separate parts from Mastra, Paperclip and Huly; keep our own core as the only thing that moves work. Details and evidence: [[Parts plan]]. Copying starts only when the owner says to start coding and accepts the licences, as entry 9 requires. Corrects entry 7 on Pi Roam: it does have a documented plugin system, but its parts need Pi Roam running, so it stays separate.

## 13. Customers bring their own AI account through the maker's tool
**2026-12-26, accepted.** The owner's decision: we provide the interface; the customer's installed and signed-in CLI does the work. API keys are supported too. We never collect or store a plan login, and we run the tools unmodified. Rules and sources: [[Parts plan]].

## 14. Onlook stays a separate app
**2026-12-26, proposed.** Connect through pull requests later; use its sign-in code as a guide.

## 15. Two products, built in two sessions
**2026-12-26, accepted, owner's decision.** Replaces the parts of entries 7 and 12 that kept Paperclip and Pi Roam outside.

- **Our app (`app/`):** Obvious-style factory with Paperclip and Huly installed in it. Our core still decides every move; Paperclip and Huly are connected to it, so one request never has two owners.
- **Pi Roam, modified (`roam/`):** runs other agent tools too, then gets Huly inside.
- **Both** offer three ways to connect: a detected CLI, the customer's own subscription through that CLI's own sign-in, or an API key. With an API key the customer picks the harness: Pi, OpenCode or Codex.
- Entry 13's rules on subscriptions apply to both.
- Coding is allowed from now on.


## 16. Checks run in the macOS sandbox, on a fresh copy
**2026-12-26, accepted.** Replaces the last sentence of entry 5.

- Checks have no network, not even to this computer, and can write only in their copy of the repository and a private temporary folder. So code under test cannot approve itself through our server. Tried by hand before building: the server, IPv6, `0.0.0.0`, writes outside and the Keychain were all refused.
- The build, each check and the review get their own new copy at a path that is never used again. (Changed the same night: one shared copy let a first check change what a second one saw, and let a leftover process change what the reviewer read. The second review proved both.)
- Git is told where its own data is and never reads the copy's `.git` file.
- **Cost, important:** checks cannot download anything, and ignored folders such as `node_modules` are not there. A project that must install packages before testing cannot pass its checks yet. It needs a separate, recorded "prepare" step; see [[To do]].
- **Cost:** tests that open a local web server fail too.
- **macOS only.** On other systems the factory refuses to start. A Linux sandbox comes when a customer needs it.
- Reading is not restricted: a check can read files the user can read, but it cannot send them anywhere except its own log.

## 17. Desktop only, for macOS, Windows and Linux
**2026-12-26, accepted, owner's decision.** Replaces the web page as the product's interface.

- The TypeScript core and engine stay, as a local service. The front end is a Rust desktop app. No browser version ships.
- `app/web` stays only as a test tool until the desktop app has the same screens, then it is removed.
- The desktop app starts the service. The service makes a new secret at each start and refuses every request without it, so no other program on the computer can approve a run by calling the port.
- Every screen is built from one design system. People can edit, save, import and export themes. Name, logo and brand colours sit in one brand file, so the app can be sold under another name. Licence notices always stay visible in the app.
- The framework (GPUI with the owner's own component kit, or Rune) is decided after a small trial; see the next entry.
- Open: checks run only in the macOS sandbox today (entry 16). Windows and Linux need their own before the app can run checks there. Until then it must refuse on those systems, not run them unprotected.

## 18. Every dependency is checked by a script before use
**2026-12-26, accepted, owner's rule.** `npm run deps:check` in `app/` reads the npm and Rust lockfiles and fails when a package is not from the official registry, has no checksum, is under 7 days old, was withdrawn, or has a high, critical, malware or unrated report in the OSV database. It also checks npm's signatures. Install scripts are off (`app/.npmrc`). An exception needs a written reason in `app/deps-allow.json`.

- A script cannot judge whether a package is needed, or the genuine one. A person or the code reviewer does that for each new direct dependency and records it in [[Dependencies]].
- Nobody can scan for an attack that is not known yet. The 7-day wait and the exact versions only lower that risk.

## 19. How agents are connected
**2026-12-26, accepted.** Follows entry 13. Behaviour: `app/SPEC.md`, "Connections".

- One choice at a time: a tool plus either its own sign-in or a saved API key. Read again at each stage.
- Own sign-in opens the maker's own command in a Terminal window. We never see a password, code or token.
- Keys are kept only in the macOS Keychain and reach a tool only as an environment variable. With own sign-in, key variables are removed, so a key is never billed by surprise.
- Codex, OpenCode and Pi are installed into the app's own folder, at a fixed version, only when the user asks.
- Agents get file tools only. Codex, OpenCode and Pi also run in our sandbox: internet yes, this computer's own addresses no.
- **macOS first:** Keychain, Terminal and the sandbox are macOS parts. Windows and Linux need their own.

## 20. GPUI with the owner's kit; web apps in their own window and process
**2026-12-26, accepted** (delegated by the owner; trial in `app/desktop`, second opinion from Fable).

- **GPUI** (`gpui-pre` 0.3.8, `gpui-base` 0.7.1, our copies from HyperOx). It has a working trial, a kit the owner controls, and what an approval screen needs. Rune was not tried: it is not released yet and has no kit, so it would add two unknowns.
- Measured on a busy Mac: clean build 3 min 24 s, rebuild 4.4 s, 15.8 MB, 1.1 s to the first frame. Not measured: idle processor use and memory.
- **Paperclip and Huly open in their own window**, run by a small helper program (`wry`), not inside our window. In the trial, anything drawn over an embedded page was hidden behind it, the keyboard stayed with the wrong side after a dialog, and Linux could not embed at all. A helper is one way for all three systems, and a crash there cannot take the app down. Cost: a second window.
- **Risks to test:** Huly is made for Chrome, while macOS and Linux would show it with Safari's engine: editing, uploads and calls may fail. Screen reader support in GPUI is unknown. The packaged app cannot count on Node being installed, so it must bring its own.

## 21. Who may sign in how
**2026-12-26, accepted.** Changes entry 19 after the second review and a new reading of https://code.claude.com/docs/en/legal-and-compliance.

- **Claude Code:** the page says a product that runs it may not remove, disable or restrict any built-in way to sign in, including the user's own API key, and each user must sign in as themselves and is billed directly. So we have no key field of our own for Claude, and we use whatever sign-in Claude Code itself holds: plan, Console account or saved key. The app shows who pays.
- **Not supported yet:** ways set through environment variables or the Claude settings file, such as Bedrock, Google, Foundry, `ANTHROPIC_API_KEY` or a key helper. Two reasons: any program can read another program's environment on macOS (entry 16), and the mode that confines Claude Code's file tools to the copy also ignores the user's settings. We say so by name and refuse to run, rather than show "signed out" or bill something else. **This may still count as restricting a sign-in method, so it must be solved, or cleared by the owner's lawyer, before the product is sold.** Likely way: read those settings from the user's shell at the start of a stage, give them to Claude Code only, and treat it as a key agent that never overlaps a check.
- **Codex:** own sign-in or key. **OpenCode and Pi:** key only. Both keep their sign-in with settings or commands that they act on later, so an agent that may write there could get out of our sandbox.

