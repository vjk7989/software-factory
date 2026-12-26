# To do

**Coding started again on 26 December 2026, in two sessions. This file covers `app/` only; Pi Roam's is `roam-docs/To do.md`.**

Roles: Opus coordinates, Sonnet develops, a separate Opus writes tests, Haiku runs them and does small fetches, Fable advises on crucial decisions. A failing test is fixed before the next part starts.

## Phase 1: core

| Task | Subtasks | Who | State |
|---|---|---|---|
| Contract and behaviour spec | `app/src/contract.ts`, `app/SPEC.md` | Opus | Done |
| A. Rules and storage | Guards; transition table; event log | Sonnet A | Done |
| B. Engine | Processes; git copies; stages and queue; demo and Claude workers | Sonnet B | Done |
| C. Server and page | Routes; live updates; blueprint, board, runs, run page | Sonnet C | Done; the page is replaced by the desktop window |
| T. Tests | Rules, guards, storage, engine, server | Opus tester | Done |
| Run the tests | Full suite, report failures | Tester | Done |
| Fix and repeat | Send each failure to its owner | Sonnet | As found |
| Review the code | Correctness and safety | Fable, then a fresh Opus | Both done, all findings fixed |
| Try it | One request from start to finish in the browser | Opus | Done with the demo tool, up to publish |

### First review's findings, all fixed on 26 December
- [x] A worker could redirect its copy's `.git` file and commit to the owner's branch
- [x] Checks could pass using files that are not in the commit: every check now runs in a fresh copy
- [x] Code under test could approve itself through the local server: checks run in a macOS sandbox without network
- [x] `.gitattributes` could hide changes from the reviewer
- [x] Workers kept running if the factory crashed: a watchdog stops them
- [x] Smaller notes: stop time, git time limits, old results after a retry, protected paths, output size
- [x] Found by the tester: a check could read the factory's environment. No sandbox rule stops that, so the factory restarts itself without any keys
- [x] Second review, by a fresh reviewer: 14 findings, all fixed, then checked again by the same reviewer
- [x] Full suite on the first commit: 363 of 364; the last one was an outdated file list in the pipeline, fixed

Dismissed: "startup check missing". It is there now, in `main.ts`.

## Next: phase 2
- [ ] You choose a test repository and sign in to GitHub
- [ ] One supervised run with the real Claude worker (uses your Claude usage)
- [ ] GitHub issue intake, pull request publisher, evidence on the pull request

- [ ] A "prepare" step for projects that must download packages before their checks can run. Checks have no network and start from a clean copy

## Before phase 3
- [x] Docker tools installed with Colima, in `run/docker`
- [x] Intabia fork of Huly prepared, read from its source: it can send a signed message when an issue is assigned, and takes status and comments back
- [ ] Start it, after the two decisions below; test it in Safari too, because our window will use Safari's engine

## Late stage: make reused parts our own
The owner's standing rule, 26 December 2026: rebrand first, then rewrite the inside of every part taken from another project, one part at a time, without breaking anything. For each part: tests for what it does now, then the change, then the full suite and a real run. Licence notices stay.
- [ ] Paperclip
- [ ] Sandbox profile adapted from Mastra
- [ ] Huly: decided to run unmodified. Ask the owner before applying this rule to it

## Night of 26 to 27 December 2026
Goal, in order: finish part 1 (tests pass, code review, first commit and push); decide the desktop framework; a first desktop window from the design system showing real runs; as much of connections as fits.

- [x] Core: tests, two reviews, pushed
- [x] Desktop framework: GPUI
- [x] Connections: Claude, Codex, OpenCode, Pi and the demo, in the service and the window
- [x] First desktop window with real runs of the demo tool
- [ ] One real run with each tool (needs the owner, below)
- [ ] Try the window by hand: mouse, keyboard, trackpad
- [ ] Remove the temporary page in `app/web/`
- [ ] Service contract: a field that says a diff was cut, and a flag for tools with their own sign-in; the window guesses both today
- [ ] Linux and Windows: Windows passed its build and tests on GitHub; Linux compiles, all its tests still have to pass. The factory service itself still runs on macOS only, because its sandbox is
- [ ] Linux: h0x also patches `gpui-pre-linux` (accents, several keyboards, first dark frame). Take it when Linux is tried by hand
- [ ] Desktop version 2: theme editor, import and export, web windows, packaging with its own Node

### Needs the owner
- [ ] Sign in to Claude, Codex, OpenCode or Pi, or save an API key, in the app itself
- [ ] A yes before the first paid run
- [ ] Huly, before its first start: yes or no to Redpanda 25.2.14 inside it. It has an open critical report (CVE-2026-82266, its admin port has no password). Here that port is reachable only by Huly's own parts, and every version up to 26.2.2 is affected
- [ ] Huly, first account: its sign-up asks to accept the publisher's terms. Only the owner can do that
- [ ] **Before the repository goes private again**, GitHub builds need this fixed: "recent account payments have failed or your spending limit needs to be increased". Fix it on GitHub, account `vjk7989`, Settings, Billing & plans. One run on 26 December, with the repository public for about 90 seconds, showed that Linux and Windows did not compile. That is fixed
- [ ] **Claude through Bedrock, Google, Foundry, `ANTHROPIC_API_KEY` or a key helper** is shown as "not supported yet" (record, entry 21). Decide: build it before selling, or ask the lawyer if a first version may go without. Anthropic's terms say a product may not restrict the ways to sign in
