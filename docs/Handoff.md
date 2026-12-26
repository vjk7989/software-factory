# Handoff

For whoever continues, person or agent. Read in this order: [[Factory plan]], [[Architecture record]], [[To do]], then `app/SPEC.md` and `app/src/contract.ts`.

## Where things are
- `app/`: our product, with its own git repository.
- `repos/`: other projects' code, for reading only.
- `run/`: local trial copies of Mastra's factory and Paperclip. Throwaway data.
- `docs/`: notes, plan and records.

## Rules of work
- `contract.ts` and `SPEC.md` change only through the coordinator, spec first.
- One owner per file. Tests are written from the spec, not from the code.
- Fix a failing test before starting the next part. Do not weaken a test to make it pass.
- Build only what the current phase needs.

## Trials on this Mac
Both are in `.claude/launch.json` and listen on this computer only.
- `mastra-factory`, port 4111. Login removed by `src/mastra/local-auth.ts`, for local use only. The linked repository is a made-up database row and GitLab points at a dead address. No model connected.
- `paperclip`, port 3100. Its own no-login local mode, data in `run/paperclip/.data`. One sample company, no agents.

- **Shared Mac:** run heavy builds and full test suites with `app/scripts/ci/locked.pl <minutes> <command>`. It waits for the lock shared by all sessions, then stops the job and everything it started when the time is up (exit code 124, counts as failed). About twice the normal time, never over 45 minutes; the test suite gets 5. At most 6 compile jobs. Stop below 15 GB of free disk.
- **New dependency:** check it first with `npm run deps:check` in `app/`, then add it to [[Dependencies]].
- **GitHub:** `app/` is a git repository with the remote `vjk7989/software-factory`, public until the whole application is built (owner's decision, 26 December). Everything pushed is public at once: check new commits for keys, personal details and private data first. The owner allowed commits and pushes there. Commits name only the owner: no co-author or "Generated with" lines. Sign-in is set for this repository only. Never change its visibility.
- **Docker:** `. run/docker/env.sh` gives `colima`, `docker` and `docker compose`. Nothing is installed system-wide. Homebrew here belongs to another user account; leave it alone.
- **Agent tools:** Codex, OpenCode and Pi are in `run/factory/.data/tools`. Nobody is signed in to them, and none has done a run.
- **Huly (Intabia fork 0.8.87):** prepared in `run/huly`, **never started**. First time `run/huly/start.sh --pull`, later `start.sh` and `stop.sh`; address http://localhost:8087. Needs a 2.2 GB download, 8 to 10 GB of disk and 6 GB of memory. Do not start it while builds run: on 26 December it filled the memory and the disk. How it tells us about assignments and takes status back: `run/huly/README.md`. Two decisions wait in [[To do]].

## State
Night of 26 to 27 December 2026:
- **Core (part 1):** finished, reviewed twice, tested, pushed.
- **Connections (part 2):** finished in the service and in the window, reviewed, tested against stand-in tools, pushed. **No real tool has done a run**; that needs the owner's sign-in and a yes to the first paid run. The tool is chosen in the app, not in the config file.
- **Desktop, first version:** a real window (GPUI; [[Architecture record]], entry 20) with Runs, one run with its diff and Approve, Connections, Settings with themes, and Licences. It starts the service itself. Tried with the demo tool, driven by a script; nobody has used it by hand yet. Only built on this Mac. Plan and rules: `app/desktop/DESIGN.md`.
- **Start the window** from the project folder: `FACTORY_CONFIG=$PWD/run/factory/config.json FACTORY_DATA=$PWD/run/factory/.data-desktop cargo run --manifest-path app/desktop/Cargo.toml` (a longer build goes through `locked.pl 40`). It starts its own service on a free port and stops it when it closes. It has its own data folder because an older copy on port 4300 uses `.data`. Choose a tool under Connections first. Pictures without a screen: build with `--features shots`.
- **Temporary:** the page in `app/web/`, its cookie sign-in and `/?token=`. Remove them, with React and Vite, once the owner has tried the window.
- **Builds on GitHub** start again now that the repository is public. When it is private again they need the billing of `vjk7989` fixed. Windows passed its full desktop build and tests on 26 December; Linux compiled, and failed one test that was itself at fault. The Mac's own pipeline is `scripts/ci/local.sh`.
- **Next:** part 3, Paperclip inside the app. See [[To do]].
