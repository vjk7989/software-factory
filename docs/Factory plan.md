# Factory plan

2026-12-26. This replaces the first draft, which assumed an internal tool. We are now building a product to sell, competing with Obvious. Why each choice was made: [[Architecture record]]. What we reuse from other products, and the build order: [[Parts plan]]. What is happening now: [[To do]]. Full list of what Obvious claims: [[Obvious features]].

## What we are building

A request goes in. Agents plan, build, check and review it. A person approves. A finished change comes out. It has a blueprint of stages, live runs, metrics and a board of cards by phase, with Huly for issues, chat and documents inside it.

## How we differ from Obvious

1. **Rules are code, not judgement.** Work moves only on recorded evidence: exit codes, commit IDs, a person's click. Obvious's own pages describe routing by a "judged condition".
2. **You can run it yourself.** Your code and keys can stay on your own machines. Obvious mentions running agents on your own servers, but we found no self-hosted version of the product.
3. **Project management included**, through Huly, rather than only connecting to Linear or Jira.
4. **Every decision can be replayed** from an append-only log, refused actions included.

These are positions to test with customers, not proven advantages.

## Phases

Each phase must work and pass its tests before the next starts.

| Phase | What you can do at the end | Obvious features it covers |
|---|---|---|
| **1. Core** (in progress) | Add a request on this Mac and watch it get built, checked, reviewed, approved and left on a branch | CI gate, human approval gate, review gate, return targets, auto-fix loop, required checks, reviewer agent, finding severity, shipping criteria (fixed), human merge, run audit log, needs-attention view, compact blueprint, web app |
| **2. Real pull requests** | Connect GitHub; work starts from an issue and ends in a pull request with its evidence | Ticket assignment, GitHub, evidence bundle, QA checklist, reading guide, repo contract file, agent guidance file, environment check, fix notifications |
| **3. Huly inside** | Issues, chat and documents in our app; assigning a Huly issue starts a run and its status follows | Work inbox, comments, documents, projects, workspace search, collaboration, questions card |
| **4. Plan first** | Agents research and write a plan; nothing is built until you approve it | Blueprint, plan approval, research step, revise before code, build sizing, plan comments, multi-task work |
| **5. Your own workflows** | Edit stages, owners, gates and routes; versions and rollback | Loop designer, condition routing (by rules), workflow versioning, ownership by path, templates, role-based agents, skills, scheduled runs, Slack intake |
| **6. Safe to sell** | Accounts, teams, isolated sandboxes, spending limits, billing | Sign-in, roles, SSO, audit log, secret handling, cloud sandbox and snapshots, command permissions, model choice, allow list, failover, cost per task, plans and seats, encryption, backups |
| **7. Trust** | Low-risk changes can merge on their own under your policy | Browser and device QA, adversarial checks, nine review checks, risk classes, hot zones, merge policy, release gates, multi-PR release, sealed evidence record |
| **8. Gets better** | The factory learns from reviews and reports on itself | Review-driven suggestions, approve or dismiss, lessons, memory, skill proposals, reports, digest, benchmarks, leaderboard |
| **9. Everywhere** | Mac and iPhone apps, voice, more connectors | Mac app, iPhone app, widgets, voice, CarPlay, Bitbucket, Azure, Jira, Linear, Notion, Sentry and the rest of the integrations |

Phases 1 to 5 make something worth showing to a customer. Phase 6 must come before anyone outside your team uses it: until then agents run on the same computer with no isolation.

### Obvious features code alone cannot give us

| Feature | What it needs |
|---|---|
| Up to $1M warranty and "seal" | An insurer and lawyers |
| SOC 2, ISO 27001, HIPAA readiness | An auditor and months of operating records |
| Penetration tests, managed factory, training | People and suppliers |

### Left out unless a customer asks

Spreadsheets with ratings and gallery views, freehand canvas, image generation, cover images, meeting recording, read-aloud, agent personality settings, prototypes published with a PIN, customer-trained models. They make Obvious a general workspace; none of them moves a change through the factory. Huly already covers part of documents and drive.

## The other products

| Product | Decision | Why |
|---|---|---|
| **Huly** | Inside, phase 3 | You asked for it. It has an API and its page can be embedded. The original is frozen, so test the active Intabia fork first. It needs Docker |
| **Paperclip** | Separate app; reuse its Claude output reader | It runs its own agents, so putting it inside gives two bosses for the same work |
| **LoopForge** | Separate app; rebuild its ideas | It is a whole rival factory, needs Docker and MySQL, and blocks embedding. Its reusable workflows are our phase 5 |
| **Pi Roam** | Separate app | Its parts only run inside Pi Roam. A small plugin showing our factory there is possible later |
| **Mastra** | Use parts, not its factory | Its sandbox, agent instructions and packages are reusable. In its factory, agents report the outcome that moves a card, which breaks the deterministic rule |

## Decisions for you

| Question | What I assume until you answer |
|---|---|
| Sell self-hosted, hosted, or both? | Self-hosted first |
| Can the reviewer agent block a change? | Yes, it can send work back, but it can never approve |
| Is the Intabia fork of Huly acceptable? | Test it before deciding |
| Which coding agents at launch? | Claude Code first |
| Open source or closed? | Closed, nothing published |

## Risks

- **Size.** We counted 164 features on Obvious's pages. Matching all of them is a long programme; phases 1 to 5 are the part that wins or loses a comparison.
- **Isolation.** Checks run the customer's own code. Before phase 6 this is safe only for repositories you trust.
- **Licences.** Your lawyer settles these. To cover before selling: Huly (EPL-2.0), and any code we later take from Mastra, Paperclip or Superplane.
- **Claims.** What Obvious offers comes from its own pages. We have not used the product.
