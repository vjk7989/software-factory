# Obvious feature inventory

Checked 2026-12-26 from public pages only (no sign-in, forms or downloads). Everything below is Obvious's own claim as stated on its pages. Numbers marked "example" come from demo screens, not from a stated product limit.

| Area | Feature | What it does in plain words | Page URL |
| --- | --- | --- | --- |
| intake | Slack intake | Users tag Obvious in a Slack channel or thread to start a task. | https://www.obvious.ai/autobuild |
| intake | Ticket assignment | Assigning a ticket to Obvious starts a build task. | https://www.obvious.ai/autobuild |
| intake | Scheduled runs | Recurring work such as dependency updates runs on a schedule. | https://www.obvious.ai/autobuild |
| intake | Autonomous bug triage | A triage agent reads each bug report within minutes, checks for duplicates, tries to reproduce, and sorts it into fix, build, ask, or hand to a person. | https://www.obvious.ai/autonomous-faq |
| intake | Feature request filtering | Requests are weighed against the product purpose the owners wrote down; off-direction requests are declined with a reason. | https://www.obvious.ai/autonomous-faq |
| intake | Hand-off to a human | A reporter can ask for a person; security, billing and data reports always go to a person. | https://www.obvious.ai/autonomous-faq |
| intake | Voice request | Users speak a task on desktop or mobile and the agent starts working. | https://www.obvious.ai/desktop |
| intake | Hands-free start | On iPhone, a spoken task starts an agent build before the user parks. | https://www.obvious.ai/mobile |
| intake | CarPlay control | Users start, hear and check agent tasks by voice in CarPlay. | https://www.obvious.ai/mobile |
| intake | Partner @Obvious | Partners in a shared chat can mention Obvious and the work returns to the project. | https://www.obvious.ai/collaboration |
| intake | Fix notifications | When a linked issue ships, every reporter gets one note on the channel they used; it can be turned off per bug and rolled out behind a flag. | https://www.obvious.ai/artifacts |
| planning/spec | Blueprint | Obvious writes an architecture and plan document from the request, researched against the codebase, with the tests. | https://www.obvious.ai/autobuild |
| planning/spec | Plan approval gate | Nothing is built until a person approves the blueprint or plan. | https://www.obvious.ai/autobuild |
| planning/spec | Research step | A researcher agent reads the codebase and sources before the spec is written. | https://www.obvious.ai/factories |
| planning/spec | Plan tool | The agent shows its understood goal and ordered steps before running complex work. | https://www.obvious.ai/features/all |
| planning/spec | Blueprint comments | People pin comments to a blueprint step and mention the agent to get an answer in the thread. | https://www.obvious.ai/collaboration |
| planning/spec | Revise before code | A reviewer can comment on and revise the approach before any code is written. | https://www.obvious.ai/autobuild |
| planning/spec | Build sizing | An orchestrator sizes each build as small or other, so a one-line fix skips research and spec. | https://www.obvious.ai/factories |
| planning/spec | Product purpose spec | Owners write what the product is for, and agents use it to accept or decline requests. | https://www.obvious.ai/autonomous-faq |
| planning/spec | Prototyping | Users get a working prototype in minutes, with example output of three takes to choose from. | https://www.obvious.ai/ |
| workflow builder | Loop designer | Users map each step with an owner, done criteria, skills and knowledge base attached. | https://www.obvious.ai/factories |
| workflow builder | Human approval gates | A step can require user approval before the next step runs. | https://www.obvious.ai/factories |
| workflow builder | CI gate | A step can require CI to be green before the next step runs. | https://www.obvious.ai/factories |
| workflow builder | Review gate | A step can require a review check to pass before the next step runs. | https://www.obvious.ai/factories |
| workflow builder | Condition routing | Steps route to different paths by a judged condition, with a required fallback route. | https://www.obvious.ai/factories |
| workflow builder | Return targets | On failure a gate returns the work to an earlier step; only earlier steps are allowed. | https://www.obvious.ai/factories |
| workflow builder | Workflow versioning | Every save makes a new version; running builds keep their starting version; any version can be rolled back or made the team default. | https://www.obvious.ai/factories |
| workflow builder | Compact and detailed views | The workflow can be shown in a compact or detailed view. | https://www.obvious.ai/factories |
| workflow builder | Repo contract file | A config file in the repo sets base branch, merge method (example: squash), CI commands, QA paths and review rules. | https://www.obvious.ai/autobuild |
| workflow builder | Agent guidance file | A repo file holds rules and guidance for agents, and a folder holds their runbooks. | https://www.obvious.ai/autobuild |
| workflow builder | Shipping criteria | The owners set the conditions a change must meet before it ships without a human. | https://www.obvious.ai/autonomous-faq |
| workflow builder | Human-merge setting | A repo option that makes a person perform every merge. | https://www.obvious.ai/autobuild |
| workflow builder | Ownership routing by path | Changes are routed to named owners or a reviewer agent by file pattern (example: auth and billing paths to named people). | https://www.obvious.ai/autobuild |
| workflow builder | Project templates | A project structure, with its artifacts and tasks, can be saved as a reusable template. | https://www.obvious.ai/features/all |
| agents | Role-based agents | Agents have a name, role, knowledge, skills, connectors, model and visibility (private, team or workspace). | https://www.obvious.ai/agents |
| agents | Agent personality settings | Users set style, tone, formality, warmth, candor, response length and conviction. | https://www.obvious.ai/agents |
| agents | Agent memory scopes | Each agent's memory is kept per person, per project or global. | https://www.obvious.ai/self-improvement |
| agents | Agent sharing | An agent can be shared with a person, a team or the workspace, with use or edit rights. | https://www.obvious.ai/agents |
| agents | Routines | Agents run on a schedule in the background and report back, and a proposed routine needs approval. | https://www.obvious.ai/agents |
| agents | Parallel threads | A large task is split by the agent into threads, each with one objective, and merged into one result. | https://www.obvious.ai/agents |
| agents | Specialist agents | Specialists such as coder, reviewer, QA, writer and data analyst split the work on one request. | https://www.obvious.ai/agents |
| agents | Knowledge sources | Agents read connected sources such as Notion, Drive, GitHub and Slack before they start. | https://www.obvious.ai/self-improvement |
| agents | Knowledge moderation | New knowledge can wait for review, and admin policy can block keeping certain data. | https://www.obvious.ai/self-improvement |
| agents | Model training on own work | Enterprise customers can train a model on their own work. | https://www.obvious.ai/self-improvement |
| agents | Work inbox | Tasks sort into needs you, for review, in progress, queued, snoozed and done. | https://www.obvious.ai/work |
| agents | Snooze asks | A pending decision can be snoozed to a time, a PR merge, a reply, or when the agent says it is ready. | https://www.obvious.ai/work |
| agents | Typed asks | Approvals arrive as typed asks: approve a PR, add a key, or allow a command. | https://www.obvious.ai/work |
| agents | Factory Cockpit | One view of active, needs-attention and completed runs across projects. | https://www.obvious.ai/autobuild |
| agents | Questions card | The agent asks for missing information in a card with the answer type it needs. | https://www.obvious.ai/features/all |
| agents | Modes | A mode setting picks how the agent balances speed and deliberation (example: Auto). | https://www.obvious.ai/features/all |
| agents | Highlight agent | A user highlights text in a doc and @mentions the agent to revise it. | https://www.obvious.ai/features/all |
| agents | Memory (product page) | The agent keeps facts such as report format or fiscal year for later work. | https://www.obvious.ai/features/all |
| agents | Subthreads | The agent breaks a multi-part request into independent subthreads. | https://www.obvious.ai/features/all |
| agents | Web research | The agent searches and reads web pages and writes findings into the project. | https://www.obvious.ai/features/all |
| agents | Image generation | The agent generates and edits images. | https://www.obvious.ai/features/all |
| agents | Shared agent meetings | Agents can take part in group threads with a team and answer questions from their own memory. | https://www.obvious.ai/agents |
| building/sandbox | Cloud sandbox per task | Each task runs in its own cloud environment, many at once (example: 4 vCPU, 8 GB). | https://www.obvious.ai/autobuild |
| building/sandbox | Environment check | Obvious checks that the repo installs, builds and tests before agents start. | https://www.obvious.ai/autobuild |
| building/sandbox | Environment snapshot | A saved snapshot lets later tasks start in seconds. | https://www.obvious.ai/autobuild |
| building/sandbox | Security onboarding scan | Before access, a repo scan runs secrets, dependency and stack checks (example: 47 advisories, 4 secrets). | https://www.obvious.ai/autobuild |
| building/sandbox | Cloud computers | Cloud agents keep working while the laptop is closed. | https://www.obvious.ai/desktop |
| building/sandbox | Run location choice | Agents run on the user's computer, in the cloud, or on own servers. | https://www.obvious.ai/desktop |
| building/sandbox | Command permissions | Commands, network and file access each have Always, Ask or Never settings. | https://www.obvious.ai/desktop |
| building/sandbox | Built-in browser | Agents and users browse sites, including local apps, in a tab inside Obvious. | https://www.obvious.ai/desktop |
| building/sandbox | Desktop use | With permission, agents work in apps on the Mac and ask first unless always allowed. | https://www.obvious.ai/desktop |
| building/sandbox | Code sandbox | Agents get a Linux environment to run code (listed as coming soon). | https://www.obvious.ai/features/all |
| building/sandbox | Model routing (Fusion) | Each step is routed to a workhorse or frontier model, based on task complexity. | https://www.obvious.ai/fusion |
| building/sandbox | Effort levels | Effort can be set (example levels: Medium, High) and an extra max reasoning mode exists. | https://www.obvious.ai/fusion |
| building/sandbox | Model pinning | Users override routing and pin a model such as Claude, GPT or Z.ai GLM. | https://www.obvious.ai/autobuild |
| building/sandbox | Provider failover | If a provider goes down, the same model keeps running elsewhere. | https://www.obvious.ai/fusion |
| building/sandbox | Model allow list and credit limit | Admins choose which models are allowed and set a credit limit per user per period (example: 2,000 credits). | https://www.obvious.ai/fusion |
| building/sandbox | Per-task cost tracking | Spend is tracked per task, per project and per workspace, with cost per PR. | https://www.obvious.ai/autobuild |
| building/sandbox | Model list | Available models include Claude Sonnet 5.5, Opus 5.5, Fable 5.1, Haiku 5.5, GPT-6.1 Sol and GLM 5.3. | https://www.obvious.ai/fusion |
| QA/evidence | QA on rails | QA runs the same criteria on every change and records the result. | https://www.obvious.ai/autobuild |
| QA/evidence | Evidence bundle | Recordings, before and after captures, access logs, latency traces and test results are attached to each change. | https://www.obvious.ai/ |
| QA/evidence | QA checklist | Each task has a checklist of QA items with a pass count. | https://www.obvious.ai/ |
| QA/evidence | Auto-fix loop | Failed checks are fixed by an agent and re-run before a person sees them. | https://www.obvious.ai/autobuild |
| QA/evidence | Device and browser QA | QA runs flows on iOS and Android simulators and on Safari and Chrome. | https://www.obvious.ai/autobuild |
| QA/evidence | Required checks | The config lists required checks; a PR merges only when all required checks pass (example: 9 of 9). | https://www.obvious.ai/autobuild |
| QA/evidence | Adversarial attack on PRs | Each PR is attacked for access bypass, session replay, injection and data loss; any working attack blocks clearance. | https://www.obvious.ai/automerge |
| QA/evidence | Factory review checks | Nine checks cover architecture, reuse, design, access, data, performance, security, release and evidence. | https://www.obvious.ai/ |
| QA/evidence | Tamper-proof evidence record | Revision, checks and reviewers are bound into one record the author cannot change. | https://www.obvious.ai/ |
| QA/evidence | Red-team audit service | Paid penetration tests and red-team engagements within an approved scope. | https://www.obvious.ai/autonomous-faq |
| review/merge | Reviewer agent | A reviewer agent reviews each PR against the approved spec and the diff. | https://www.obvious.ai/factories |
| review/merge | Reading guide | Each PR comes with a guide that lists the high, medium and low risk files to read first. | https://www.obvious.ai/autobuild |
| review/merge | Finding severity | Findings are rated from Suggestion to Blocker; a Blocker stops automatic shipping. | https://www.obvious.ai/autonomous-faq |
| review/merge | Release gates | Release steps pin what ships, stage the rollout, and test the rollback. | https://www.obvious.ai/ |
| review/merge | Multi-PR release | Projects with several PRs are released together. | https://www.obvious.ai/autobuild |
| review/merge | Deploy approval task | A deploy PR to production waits for a person's approval. | https://www.obvious.ai/work |
| review/merge | AutoMerge clearance | Low-risk PRs are cleared to merge without human review; critical areas go to the team. | https://www.obvious.ai/automerge |
| review/merge | AutoMerge risk classes | Each area is classed low, elevated or high from the data and customers it touches. | https://www.obvious.ai/automerge |
| review/merge | AutoMerge hot zones | Sign-in, permissions, billing and customer data paths are mapped and always reviewed by a person. | https://www.obvious.ai/automerge |
| review/merge | AutoMerge policy | Owners choose which change types AutoMerge may clear (example: copy and tests yes, public API no). | https://www.obvious.ai/automerge |
| review/merge | AutoMerge warranty | Covered releases carry a warranty of $50,000 per enrolled customer, or $1M on a qualifying plan, per warranty year. | https://www.obvious.ai/automerge |
| review/merge | Insurance backing | The warranty is backed by a Corgi insurance policy issued to Obvious. | https://www.obvious.ai/pricing |
| review/merge | Obvious Seal | Code with the Obvious seal carries liability coverage even with no human reviewer. | https://www.obvious.ai/pricing |
| learning/improvement | Review-driven suggestions | Obvious proposes up to three skill or check changes per day, each with the reviews behind it. | https://www.obvious.ai/self-improvement |
| learning/improvement | Approve, edit or dismiss | Each proposed change waits for approval, edit or dismissal; a dismissal with a reason does not return. | https://www.obvious.ai/self-improvement |
| learning/improvement | Teach a lesson once | When three people leave the same note, it becomes a rule the agent follows after approval. | https://www.obvious.ai/self-improvement |
| learning/improvement | Nightly memory sort | Each night memory is merged, shortened and promoted across projects. | https://www.obvious.ai/self-improvement |
| learning/improvement | Skill evolution | Agents identify gaps in skills and propose revisions, which apply automatically or wait for review. | https://www.obvious.ai/agents |
| learning/improvement | Accuracy and cost per task | Accuracy and cost per task are shown and tracked over runs (example: 71% to 93%). | https://www.obvious.ai/agents |
| learning/improvement | Builder leaderboard | Builds finished, PRs merged and credit spend per builder over 7, 30 or 90 days. | https://www.obvious.ai/self-improvement |
| integrations | Git hosts | GitHub, GitLab, Bitbucket and Azure are listed for repos. | https://www.obvious.ai/autobuild |
| integrations | Planning tools | Linear, Notion, Slack, Jira and Confluence are listed. | https://www.obvious.ai/integrations |
| integrations | CI and test tools | CircleCI, Buildkite, Cypress, Playwright and Snyk are listed. | https://www.obvious.ai/autobuild |
| integrations | Cloud and deploy | AWS, Vercel, Google Cloud, Docker and Cloudflare are listed. | https://www.obvious.ai/autobuild |
| integrations | Observability and data | Datadog, Sentry, PostHog, Snowflake, PostgreSQL, Statsig, incident.io, Fullstory, Dash0 and Braintrust are listed. | https://www.obvious.ai/integrations |
| integrations | Design and docs storage | Figma, Google Drive, Dropbox and SharePoint are listed. | https://www.obvious.ai/integrations |
| integrations | Email and calendar | Gmail, Outlook, Google Calendar and Zoom links are listed. | https://www.obvious.ai/integrations |
| integrations | Meeting notes import | Granola, Fathom, Fireflies, Otter AI (needs Otter Enterprise), Fellow, Read.ai, Avoma, Circleback, Plaud, Krisp and Wispr Flow are listed. | https://www.obvious.ai/integrations |
| integrations | Sales and support | Attio, Salesforce, Stripe and Intercom are listed. | https://www.obvious.ai/integrations |
| integrations | Connectors and MCP | Connectors pull live data from tools, with a claim of 50+ sources. | https://www.obvious.ai/enterprise |
| integrations | Granola MCP | Connected Granola history can be queried by the agent (listed as coming soon). | https://www.obvious.ai/features/all |
| integrations | API integrations | The agent calls REST APIs without code (listed as coming soon). | https://www.obvious.ai/features/all |
| security/compliance | Certifications | ISO 27001 and SOC 2 Type II are claimed; GDPR and CCPA compliance and HIPAA readiness are stated. | https://www.obvious.ai/security |
| security/compliance | Encryption | Data is encrypted at rest with AES-256 and in transit with TLS 1.3. | https://www.obvious.ai/security |
| security/compliance | RBAC and MFA | Role-based access and multi-factor authentication are available. | https://www.obvious.ai/security |
| security/compliance | SSO and SCIM | SAML 2.0 and OIDC single sign-on, and SCIM user provisioning, are enterprise features. | https://www.obvious.ai/enterprise |
| security/compliance | Audit logs | Audit logs record administrative actions, and enterprise logs are described as immutable. | https://www.obvious.ai/security |
| security/compliance | Tenant data isolation | Data is isolated between tenants; enterprise adds isolation between projects. | https://www.obvious.ai/security |
| security/compliance | Backups and retention | Point-in-time backups and retention policies with automatic deletion are stated. | https://www.obvious.ai/security |
| security/compliance | Third-party pen tests | Third-party penetration tests and 24/7 monitoring are stated. | https://www.obvious.ai/security |
| security/compliance | Domain auto-join | Anyone with a company email domain can join automatically (enterprise). | https://www.obvious.ai/enterprise |
| security/compliance | Content policies | Admin content policies guard AI use (details not shown). | https://www.obvious.ai/enterprise |
| security/compliance | Secret handling | Pasted keys are encrypted and the platform can use them but never read them back. | https://www.obvious.ai/ |
| apps/devices | Mac desktop app | A Mac app where agents build, browse and ship. | https://www.obvious.ai/desktop |
| apps/devices | Web app | Projects and chats work in a browser as well as desktop and mobile. | https://www.obvious.ai/desktop |
| apps/devices | iPhone app | Chats, builds, PR approvals and decisions run on iPhone. | https://www.obvious.ai/mobile |
| apps/devices | Lock Screen decisions | Pending asks appear on the iPhone Lock Screen with answer buttons. | https://www.obvious.ai/mobile |
| apps/devices | iPhone widget | A home screen widget shows what is running. | https://www.obvious.ai/agents |
| apps/devices | iPhone app access | Agents can use Calendar, Reminders and Contacts, each behind iOS permission prompts. | https://www.obvious.ai/mobile |
| apps/devices | Meeting recording | The Mac app records Zoom, Meet or Teams calls with live transcription and notes. | https://www.obvious.ai/desktop |
| apps/devices | Audio recording in projects | Users record audio in a project with a live transcript (listed as coming soon). | https://www.obvious.ai/features/all |
| apps/devices | Read aloud | A document can be read aloud through a playback bar. | https://www.obvious.ai/features/all |
| metrics/reporting | Factory reports | Reports show PRs per week, cost per PR and autonomy percent with week-over-week change. | https://www.obvious.ai/self-improvement |
| metrics/reporting | Insights | Tasks are counted by status and completed work is charted over the week. | https://www.obvious.ai/work |
| metrics/reporting | Daily digest | A daily digest in the workspace and Slack sums up PRs opened, merged and closed. | https://www.obvious.ai/autobuild |
| metrics/reporting | Run audit log | Every run keeps a log of what happened. | https://www.obvious.ai/autobuild |
| metrics/reporting | Fusion allowance meter | The account menu shows how much of the monthly Fusion allowance is left. | https://www.obvious.ai/fusion |
| pricing/plan limits | Standard plan | $199 per seat per month with 1x Fusion usage, 100 GB storage, and a 7-day trial. | https://www.obvious.ai/pricing |
| pricing/plan limits | Pro plan | $499 per seat per month with 5x Fusion usage, 100 GB storage, and up to $1M liability coverage. | https://www.obvious.ai/pricing |
| pricing/plan limits | Enterprise plan | Custom pricing, unlimited storage, custom roles, data isolation, security review and a named account manager. | https://www.obvious.ai/pricing |
| pricing/plan limits | Trial | Each new workspace gets one shared 7-day trial of Standard or Pro. | https://www.obvious.ai/pricing |
| pricing/plan limits | Extra usage | After the plan's Fusion allowance, other models bill at API rate; extra credits cost $0.85 each. | https://www.obvious.ai/pricing |
| pricing/plan limits | Members and projects | Members and projects are unlimited on all plans. | https://www.obvious.ai/pricing |
| pricing/plan limits | Seat rules | After the trial, admins choose who gets a paid seat; collaborators are not automatically paid. | https://www.obvious.ai/pricing |
| other | Projects and folders | Projects hold shared memory and artifacts; folders nest and hold artifacts. | https://www.obvious.ai/features/all |
| other | Command K | Ctrl or Cmd K focuses search from anywhere. | https://www.obvious.ai/features/all |
| other | Workspace search | Search finds shared and own projects, conversations and artifacts. | https://www.obvious.ai/collaboration |
| other | Artifact drive | Docs, workbooks, prototypes and PRs land in one drive and can be commented to revise. | https://www.obvious.ai/artifacts |
| other | Artifact forms | Output forms include folio, workbook, blueprint, visual and prototype. | https://www.obvious.ai/artifacts |
| other | Documents | Docs embed tasks, cover images, charts, videos and inline comments. | https://www.obvious.ai/features/all |
| other | Live cells | Sheets show teammates' selected cells live on the web and allow cell comments. | https://www.obvious.ai/collaboration |
| other | Checklists | A sheet becomes a checklist with checkboxes and progress. | https://www.obvious.ai/features/views/checklists |
| other | Gallery and grouped views | Sheets show as a card grid or grouped views. | https://www.obvious.ai/features/all |
| other | Rating field | A field stores a 0 to 5 star rating as an integer. | https://www.obvious.ai/features/all |
| other | Dashboards | Dashboards are built from a sheet as bar, line, pie, area, donut, scatter or radar charts. | https://www.obvious.ai/features/artifacts/dashboards |
| other | Canvas | A freehand whiteboard for drawings and diagrams. | https://www.obvious.ai/features/all |
| other | Doc cover images | A banner image can be added to any doc by a message. | https://www.obvious.ai/features/all |
| other | Publish with PIN | Apps and pages can be public, behind a 4-digit PIN, or behind a password. | https://www.obvious.ai/collaboration |
| other | Shared meeting notes | Meeting notes reach attendees, and outsiders get a personal link. | https://www.obvious.ai/collaboration |
| other | Enterprise workspace | Projects, connectors, deep research and reports are sold as enterprise capabilities. | https://www.obvious.ai/enterprise |
| other | Services | Managed factory, red-team audit and training are sold as services. | https://www.obvious.ai/services/managed-factory |

## Not found or unclear

- Model training terms and data-use answers: the security FAQ questions (data location, AI training on customer data, export or deletion, DPA) are listed but their answers were not in the text read.
- Integrations page: the sales and support list was cut off in the read, so later entries may be missing.
- Android, Windows and Linux desktop apps are not mentioned.
- The pages do not state rate limits, storage limits per agent, or the number of concurrent cloud sandboxes.
- The AutoMerge limit by plan ("limit depends on plan") is only partly specified.
- Services pages (managed factory, training) and the red-team audit page were not scraped; only their summaries on other pages were read.
- Code sandbox, API integrations, Granola MCP and image features are listed as coming soon.
- Numbers such as the 96% merge rate, 6.9x velocity, search latency and sandbox specs appear as marketing or example figures.
- Pages failed: none. 24 pages were scraped, plus the sitemap.
