# Factory Control

An installable app (PWA) for running the **Factory** AI company from a phone or a computer:

- **Overview**: the company's stage, pull requests to merge, conversations with the team, and **Waiting for you**: one
  list of everything that needs you, counted in the heading. It holds gates to approve, open questions to answer (per
  product, saying how many block the team), a backlog to approve in Plan, the product to try in internal alpha (until
  the alpha log has a dated session), testers to invite in external testing, a video's brief or script to approve once
  it is written, a final cut to approve or a video to post, proposals to decide, and conversations where the team
  replied last and waits for you (not while its run is still working). In external testing, inviting testers counts
  as done once the status Log, after the G4 approval, says the testers were invited. Every product or video marked "Needs you" is in it.
- **Questions**: everything the team asked you, in three groups: **Open — waiting for you** (questions that block the
  work first, and conversations where the team waits for your reply), **Answer sent — the team will record it** (your
  answer, and a link to the conversation) and **Answered** (the answer and its date). A question counts as answered when
  it is marked so in `open-questions.md` (`[answered]`, or an Answer line with real text) or is in `decisions.md`.
  Filter by product (kept in the address, `#questions?product=<slug>`) and search by Q-number or words. Answering shows
  the team's options as buttons that fill in your answer; you can still write your own. The tab shows how many are open.
- **Quality**: what the independent checks found, from each product's test audits (`docs/audits/STORY-*.md`) and code
  reviews (`docs/reviews/STORY-*.md`): stories checked, stories through quality first time, promises (acceptance
  criteria) checked, planted bugs caught (the mutation score) and open findings; the findings by type (security,
  compliance and privacy, weak or missing tests, correctness, UX and accessibility, architecture, documentation,
  maintainability, other); stories not through quality yet; the tests done per story; and every finding, filterable.
  "What the words mean" explains the terms. The reports are read in the background after the Overview draws, and
  again after Refresh. The Overview has a small Quality card.
- **Look**: a calm emerald green-blue in light and dark mode, with every text and control colour checked for contrast
  (WCAG 2.2 AA). On a phone the bottom bar has Overview, Questions, Projects, Team and **More** (Quality, KPIs,
  Organisation, Workflows, Settings); from 900px wide all sections show in one row.
- **Organisation**: every department and agent. Switch them on or off (silenced agents can't run), edit roles, move or remove staff, and add agents or departments. All changes are saved together as one commit. Each agent shows the model it runs on (Opus, Sonnet or Haiku, from the `model:` line of its `.claude/agents/<id>.md`; "—" when it has none), read only when the page opens; the Chief of Staff runs on your session's model, new agents start on Sonnet, and *Why these models* opens the Models section of Factory's `docs/process.md`.
- **Modes** (top of Organisation): switch whole departments on or off in one click, for example **Just build software**
  (product, design, engineering and quality on; marketing, videos, finance and growth off), **Full company** or
  **Launch**. Before you switch, a preview says what stops: each workflow step whose people would all be silenced, marked
  "skipped and reported" (optional work) or "stops here" (a protected step such as tests, reviews or a gate), plus
  company-wide effects such as "No cost notes" or "Videos pause", and which departments come back on. Any department
  but the Executive Office can be turned off; the app warns, and the team stops when it reaches a step that needs a
  silenced department. Switching is one commit to `company/org.json` (only the departments' `active` flags change;
  agents silenced on their own stay silenced). **Edit modes** renames them, changes their description, sets each
  department on or off, adds or deletes modes, and saves `company/modes.json` (the built-in modes are used until it
  exists). The Overview shows the current mode, or "Custom" when no mode matches.
- **Workflows**: how the company works.
  - An architecture view: you, GitHub and the team, with live numbers.
  - Every workflow as swimlanes: who does each step, when, and what it hands on.
  - A "who works with whom" view for each agent.
  - Editing: add, remove, reorder or reassign steps, set conditions and retry loops, or create a new workflow (blank or copied) and run it.
  - Plain words: each step is described in a sentence (who does it, what it needs and produces, when it goes back), the editor asks simple questions and shows the sentence as you type, and “How to read and change a workflow” explains the terms.
  - Rules that protect the company (gates, tests before code, separation of duties, at most 3 rounds) come from Factory's
    `company/workflow-rules.json` and are checked before saving.
- **Your software** (Overview): every product and video with its stage, what is happening now, which departments are on it and whether it needs you.
- **Product cockpit** (open a product): what is happening now, each department's part (what it is doing, what it needs from the others and what it delivers, each document marked written or not yet), the current stage step by step, the requirements at a glance and every document, readable. Worked out from the workflows (who does each step, what it reads and writes) and the files the team has written.
  - "Written" means the team wrote it: a file the template copied (`_template.md`, `0000-template.md`, `.gitkeep`, a
    Summary still in italics, a backlog without a story, an alpha log without a dated session, a changelog with only
    `[Unreleased]`) does not count.
  - Your steps are never guessed done: "Answer the open questions" is done when none are left, "Use the product" when
    the alpha log has a session, and any other step of yours waits for you once the team reaches it.
  - A department that still owes a document from an earlier stage shows "Missing: …". Work whose people are all
    silenced shows "Silenced: …" and, on the board, sits in your column as blocked: only you can bring them back.
  - **Answer questions in the app**: "Now" lists the product's open questions with the team's options. Press
    *Answer…*, write or pick your answer and *Send answer*: it goes to the Chief of Staff as a command, who records it in
    `decisions.md` and continues. The app never edits the documents itself. A question with its answer sent shows
    "Answer sent (#n)" and no longer counts as waiting for you.
- **Board by department** (Projects → Board): every task in progress across all products and videos, one column per department and one for you, with a filter per product.
- **Projects**: products grouped by type, read from every working branch so you also see products still in progress, plus videos. You can create a new product or video from the company templates.
- **Ask Claude**: describe a change to teams, roles, interactions or workflows in plain words (Organisation, Workflows or Team). The Chief of Staff makes it with Factory's `/change-setup` skill, keeps the company rules, and opens a pull request for you to merge.
- **Documents, readable**: open a product to see its requirements at a glance (the PRD's summary and every story with its acceptance criteria) and every document the team wrote, grouped as requirements, market, design and architecture, quality, and status and decisions, each rendered as a page rather than Markdown. Main documents that are still the template say "Not written yet". Videos show their brief, script and storyboard; Projects → Company documents shows proposals, growth and finance reports and the playbooks. Documents are read from the branch where the team is working.
- **Team**: send a command to the Chief of Staff and answer its questions in a thread.
- **KPIs**: how well the company works, for the last 30 days (default), the last 90 days or all time. A *change* is one
  command you sent (one `factory-command` issue). The numbers follow the definitions in Factory's `docs/process.md`
  ("KPIs"):
  - **Time per change**: from sending the command to merging its pull request (the one on the team's
    `claude/issue-<n>-…` branch); median, with the average. **Agent time per change**: how long the agents worked on it.
  - **Tokens per change**: all four kinds together (input, output, cache read, cache write), with the total and the
    cost equivalent at API prices. Runs on your subscription are not billed per token.
  - **Defects after completion**: bug stories found after a story was done, per done story. **First-pass yield**: done
    stories built in one round. Both are all-time, from the story files.
  - **PM savings**: what the project manager estimates it saved by skipping or shrinking optional work, from each
    product's `docs/resources.md`. Estimates, all-time.
  - Tables by product (with a Company row for commands that name no product) and by kind of command, and the 20 most
    recent changes, each linking to its conversation and pull request. The Overview's **Performance** card shows time
    per change, tokens per change and the defect rate for the last 30 days.
  - Time, runs and tokens come from `metrics/runs.jsonl` on Factory's `factory-metrics` branch, written after each
    command run on GitHub (sessions you start by hand are not counted). Until Factory records runs there, the screen
    says "No run data yet". The numbers are read only when you open KPIs or the Overview, and again after *Refresh*.
- **Rules the project manager keeps**: when Factory's `workflow-rules.json` has `skip_rules`, a step the project manager
  may never skip (tests, reviews, audits, compliance, gates and your approvals) can't get a condition in the step
  editor, which says why.

The app contains **no data and no keys**. It talks straight from your device to the GitHub API with a token that stays on
your device. Your company lives in your private Factory repository. The team runs on GitHub Actions with your Claude
subscription, so it costs nothing extra.

```
 your phone / computer                     GitHub (your private Factory repo)
 ┌──────────────────┐   GitHub API        ┌───────────────────────────────────────┐
 │ Factory Control  │ ──────────────────▶ │ company/org.json, apps/, studio/, …   │
 │ (this app)       │  token on device    │ issue labelled factory-command        │
 └──────────────────┘                     │   └▶ Actions: Claude Code (your Pro)  │
                                          │        works on a branch, opens a PR  │
                                          └───────────────────────────────────────┘
```

## Setup (once)

1. **Open the app**: `https://<your-github-user>.github.io/factory-control/`.
2. **Install it.**
   - Android: in Chrome, menu → *Install app* (or *Add to Home screen*).
   - Windows or Mac: click the install icon in the address bar of Chrome or Edge.
3. **Make Factory private** (recommended): Factory → Settings → General → Danger Zone → Change visibility.
4. **Create a token**: GitHub → Settings → Developer settings → *Fine-grained tokens* → Generate.
   - Repository access: *Only select repositories* → Factory.
   - Permissions: **Contents**, **Issues** and **Pull requests** set to *Read and write*; **Actions** set to *Read*.
   - Optional, for GitHub's exact Actions minutes on the Plan screen: under *Account permissions*, **Plan** set to *Read*.
     Without it the app counts the minutes from the runs (each job rounded up to a minute, as GitHub bills).
   - Set an expiry date, then paste the token in the app's Settings and press *Save and test*.
5. **Connect Claude**:
   - On your computer, install Claude Code and run `claude setup-token`.
   - In Factory → Settings → Secrets and variables → Actions, add a secret named `CLAUDE_CODE_OAUTH_TOKEN` with that value.
6. **Install the Claude GitHub app** on Factory only: <https://github.com/apps/claude>.
7. **Test it**: Team → *Company status report* → *Send*. A reply appears in the thread within a few minutes.

**Costs.** Commands count against your Claude Pro usage limits. They also use GitHub Actions minutes, and private
repositories get 2,000 free minutes a month on GitHub Free. The app itself is hosted free on GitHub Pages.

**Security.**
- Whoever holds the token can change Factory. Keep it only on your own devices, give it an expiry date, and press
  *Forget token* on any device you stop using.
- The app never sends the token anywhere except `api.github.com`, and the offline cache never stores data from GitHub.

## How it changes Factory

| Action in the app | What happens in Factory |
|---|---|
| Save the organisation | one commit to `main`: `company/org.json` plus new or removed `.claude/agents/<id>.md` (refused if someone changed org.json in the meantime) |
| Save workflows | one commit to `main`: `company/workflows.json` (refused if it breaks a rule or changed in the meantime); Factory's `factory-refresh` then redraws `docs/workflows.md` |
| Remove an agent | refused while a workflow still uses it |
| Switch to a mode | one commit to `main`: `company/org.json` with the departments' `active` flags set (refused if org.json changed in the meantime) |
| Save modes | one commit to `main`: `company/modes.json` (checked first; refused if it changed in the meantime) |
| Silence an agent or department | `"active": false` in org.json; Factory's `guard-agents.py` hook then blocks it |
| Accept, park or reject a proposal | rewrites its `Status` and `Decision` lines in `company/proposals.md` |
| New product or video | renders `templates/app` or `templates/video` into `apps/<slug>` or `studio/<slug>` on `main`, and can start discovery |
| Approve a gate, *Next step*, answer a question, any command | opens an issue labelled `factory-command`; the `factory-command` workflow runs the Chief of Staff |
| Reply in a thread | an issue comment starting with `@claude` |
| Open KPIs | reads only: `metrics/runs.jsonl` on `factory-metrics`, the commands, closed pull requests, stories and resource plans |
| Merge | merges the pull request (after checking it has no conflicts) |

After direct edits on `main`, Factory's `factory-refresh` workflow regenerates the company dashboard.

## Development

There is no build step and there are no dependencies: plain HTML, CSS and JavaScript modules.

```bash
python3 -m http.server 8000                # then open http://localhost:8000
node --test tests/*.test.js                # unit tests (set FACTORY_DIR=../factory to also check against a Factory checkout)
FACTORY_DIR=../factory node tests/e2e.mjs  # browser test against a fake GitHub API (needs Playwright)
```

- `js/progress.js`: who is working on what, which documents are written, and where each workflow stands (no network,
  no DOM).
- `js/markdown.js`: the document renderer and its link policy.
- `js/model.js`: parsing and rules, with no network and no DOM. It mirrors `scripts/company-dashboard.py` and
  `scripts/workflows.py` (`validate`) in Factory, so keep them in step.
- `js/modes.js`: department modes: the built-in ones, applying a mode, finding the current one and what a switch
  stops (no network, no DOM). `validateModes` in `js/model.js` mirrors `validate_modes` in Factory's `scripts/workflows.py`.
- `js/kpi.js`: the KPIs from the run records, commands, pull requests, stories and resource plans (no network, no DOM).
  It mirrors `scripts/run-metrics.py` (`parse_title`) and `docs/process.md` ("KPIs") in Factory.
- `js/quality.js`: reads test audits and code reviews (rounds, verdicts, acceptance criteria, mutation score, findings
  with their severity, type and status) and sums them up (no network, no DOM). It reads both finding formats: the older
  free text and `**A-1 — major — Category: … — owner: …** — path` (Factory PR #14).
- `js/github.js`: a small client for the GitHub REST API.
- `js/app.js`: the views.
- `sw.js`: caches only the app's own files.
