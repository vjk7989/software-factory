# Parts plan: building an Obvious competitor from Mastra, Huly, Pi Roam and Paperclip

2026-12-26. Status: **plan only, no code until you say so.** Warp is out. Based on reading the code in `repos/`; none of these parts has been tried inside our app yet.

## Answer
Yes, there is reusable code, but as separate parts around our own core. The four products cannot be merged into one: each has its own server, database and way of running agents. Our core decides what happens; the parts do jobs for it.

## Parts worth taking

| Part | From | Obvious features it helps with | How | Fit |
|---|---|---|---|---|
| Sandbox for macOS and Linux (blocks network, limits writing) | Mastra `packages/core/src/workspace/sandbox/native-sandbox` | Isolation, command permissions. Aimed at the third review finding | Copy a few small files | Easy: the two main files are 358 lines and import only Node and their own types |
| Agent instructions: triage, plan, build, self-review, review, re-review | Mastra `mastracode/factory/factory-skills` | Plan first, reviewer agent, review checks | Adapt the text. Remove the lines where the agent moves the card | Easy |
| Claude output reader: tokens, cost, refusals, login errors | Paperclip `packages/adapters/claude-local/src/server/parse.ts` | Cost per task, failure messages | Copy one file, 650 lines | Easy |
| Issues, documents, chat, inbox | Huly, as its own service | Work inbox, comments, documents, projects, search | Its page inside ours, plus its API | Medium: needs Docker and one sign-in |
| Browser testing | Mastra `browser/agent-browser` | Browser QA, recordings | Package | Medium: expects Mastra's core package |
| Docker and cloud sandboxes | Mastra `workspaces/docker`, `e2b`, `daytona` | Sandbox per task, snapshots | Package | Medium: same |
| Slack and Teams | Mastra `channels/slack`, `channels/teams` | Slack intake, notifications | Package | Medium: same |
| Screen components | Mastra `packages/playground-ui` | Look of the whole app | Package | Medium: large and changes often. Try one screen first |
| Other coding agents: Codex, Cursor, Gemini | Paperclip `packages/adapters` | Model choice, failover | Package, or follow the same design | Medium |

## Parts to rebuild, using theirs as a guide

| Part | Why not copy |
|---|---|
| Mastra's board, rules and GitHub connection | Tied together: the rules folder reaches outside itself 303 times and GitHub 167 times. The agent's report also moves the card, which breaks your fixed-rules requirement |
| Paperclip's budgets and secrets | Budgets are 3,613 lines and secrets 7,321, both tied to its database |
| Pi Roam's screens: terminal, transcript, code changes, secrets, connectors | Every one is a plugin that needs Pi Roam running underneath |

## Pi Roam
Its code is now in `repos/pi/apps/roam` (MIT, version 1.12.0). It is larger than we first noted, with a documented plugin system. The sensible link is the other way round: later, a small plugin that shows our factory inside Pi Roam. It needs Node 26.15.1; this Mac has 26.6.0. It stays a separate app.

## What Obvious has that none of the four gives us
- The merge policy: risk classes, protected zones, and merging low-risk changes on its own
- The sealed evidence record
- iPhone app, CarPlay and widgets
- Warranty and certifications, which need insurers and auditors

Our core already holds the base for the first two: approval tied to one commit, and a log that is only ever added to.

## Build order

| Step | What you would see | Parts used |
|---|---|---|
| 1. Safe base | Review findings fixed, tests passing, checks run in a sandbox | Mastra sandbox |
| 2. Real agent | Claude makes a real change, using the customer's own sign-in or key; cost shown per request | Paperclip's output reader, Onlook as guide |
| 3. Plan first | It triages, asks questions and shows a plan to approve before building | Mastra's instructions |
| 4. GitHub | Issue in, pull request with evidence out | Rebuilt, Mastra as guide |
| 5. Huly inside | Issues, documents and chat in our app | Huly |
| 6. Slack and browser testing | Start work from Slack; screenshots on each change | Mastra packages |
| 7. Workflow editor, teams, cloud sandboxes | Ready for customers to try | Mastra sandboxes |

Then the rest of [[Factory plan]], phases 7 to 9.

## Customers use their own AI account

The customer installs the maker's own command-line tool (CLI) and signs in to it. Our app starts that tool, gives it the work and shows the result. We never see the password or token, and the usage is billed to them. Our `claude` worker is already written this way, but has never been run for real.

Checked on the makers' own pages, 26 December 2026. The lawyer should confirm before we sell.

| Way of connecting | Claude | ChatGPT / Codex |
|---|---|---|
| Customer's own API key | Allowed | Allowed |
| Customer's own plan, signed in to the maker's unmodified tool | Allowed with conditions (below) | Documented for open-source and locally hosted apps. Paid or remotely hosted apps must fill in an interest form first |
| Our own "Sign in with Claude" screen, or handling their token | Not allowed | Only through OpenAI's own sign-in programme |
| One person's plan shared by a whole team | Not allowed as we read it: each user signs in as themselves | Not checked |

Claude's conditions ([legal page](https://code.claude.com/docs/en/legal-and-compliance)): agree to the Commercial Terms, run Claude Code unmodified, keep all its sign-in methods, do not resell usage, and do not use their name or logo in ours. Personal plan limits assume "ordinary, individual usage", so a factory running all day for a team should use API keys.

What this means for the design:
- **App on the person's own computer:** their plan or their key.
- **Shared team server:** API keys. Plans only where each person signs in as themselves.
- Settings shows which tools are installed and signed in, and whether a run uses a plan or a paid key.
- Pi Roam is not needed for this.

## Onlook

[onlook-dev/onlook](https://github.com/onlook-dev/onlook): a desktop design tool. You see your real app on a canvas, point at something, and your own Claude Code or Codex account changes the code. Apache-2.0, 28,674 stars, last updated 24 December 2026. Code is in `repos/onlook`, read but not run.

| Question | Answer |
|---|---|
| Put it inside our app? | No. It is a whole desktop app (about 187,000 lines) with its own way of running agents |
| What to reuse | Its code for checking and starting Claude's sign-in (`apps/studio/src/main/claude`) is a good guide for our settings screen |
| How to connect it | Later: a designer works in Onlook, which makes a pull request; our factory checks, reviews and waits for approval |
| Obvious features it covers | Prototyping and canvas, which we had left out |
| Watch for | Its icons, name and sounds are not covered by its open licence |

## Ideas from two videos

**[Building your own software factory](https://www.youtube.com/watch?v=rnDm57Py54A)**, a workshop by Eric Zakariasson of Cursor (84 minutes; read from its automatic subtitles). Ideas only, no code to take.

| What he said | What we do | Step |
|---|---|---|
| Agents need a project they can start and test by themselves | A readiness check when a repository is connected: does it install, start and test? No request runs until it passes | 1 |
| Some areas should never be changed by agents, such as sign-in and encryption | Protected paths. Already in our rules | 1 |
| Give the full context up front, then let the agent work alone | A plan approved before building | 3 |
| Two tasks in the same part of the code collide | Hold a request while another is changing the same files | 4 |
| Agents record a video of themselves testing the change | Screenshots or a recording on each change | 6 |
| Cursor's agent approves low-risk changes and finds the right reviewer for the rest | Risk set by coded rules on paths and size, not by an agent. A person still approves at first | After 7 |
| Review comments show what the agent keeps getting wrong | Suggest a new rule from repeated comments; a person accepts it | After 7 |
| Agents get a way to complain about what blocks them | A "what got in my way" note on every run. Cheap and useful | 2 |
| Agents can go in circles without touching a file | Stop a run that makes no change within a time limit | 2 |

He also says plainly that even Cursor is not fully there yet: parts run on their own, and people remain accountable for what ships.

**[Building Your Own Software Factory Is Easy, Actually](https://www.youtube.com/watch?v=wGtTga5SR_4)**, Mastra's launch video (102 seconds; subtitles and three screens).

- It is the factory already running on this Mac at port 4111.
- Its settings screen lists the Triage, Planning, Review and Re-review skills. Those are the instructions in our parts table.
- Each card has "Open session" and shows where it came from and who owns it. Worth having on our board, step 3.
- Mastra says it produced more than a quarter of the pull requests they merged in its first three weeks. That is their own figure.
- The knowledge graph of what agents learn was marked "coming soon". Shared memory is still a gap we could compete on, after step 7.

## Licences, for your lawyer

| Product | Licence | Watch for |
|---|---|---|
| Mastra | Apache-2.0 | Folders named `ee` have a different licence. `packages/connect` contains Elastic-licensed provider code. We use neither |
| Paperclip | MIT | Keep the notice |
| Pi Roam | MIT | Keep the notice |
| Onlook | Apache-2.0 | Icons, brand and sounds excluded |
| Huly | EPL-2.0 | Changes to Huly's own code carry duties. We run it unchanged |
