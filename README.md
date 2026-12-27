# Product Factory

Product Factory keeps a product's definition — its capabilities, features, requirements, acceptance criteria and tests — as an append-only history of small YAML **events** stored in Git. A set of command-line tools validates that history and turns it into a readable, always-current model of the product.

It is designed for teams where AI agents and people work on the same product together. Every product change is an explicit, reviewable file, and changes on a branch can be compared with, and checked against, `main` before they are merged.

The repository describes itself: the product model in [`product-model/`](product-model/project.md) is the specification for Product Factory's own tooling.

## Why event-sourced?

- **Nothing is lost.** Changes are added as new events; history is never rewritten. You can always see what changed, when, by whom and why.
- **Reviewable change.** A proposed product change is just a set of new event files on a branch, so it goes through normal pull-request review.
- **Safe parallel work.** Events can record which version of an entity they expected to change. Before merging, the tools detect when `main` has moved on underneath a branch.
- **Traceability.** Every acceptance criterion can have test scenarios. Tests name the scenario they implement with a `[TEST-nnn]` marker and report their results to a local, git-ignored `test-events/` folder.

## Key ideas

| Term | Meaning |
| --- | --- |
| **Event** | One YAML file in `product-events/` recording a single change, such as `FeatureAdded` or `RequirementChanged`. Events are the source of truth. |
| **Product model** | The generated files in `product-model/` showing the current state. Produced by replaying the events. Never edited by hand. |
| **Projection** | The step that replays events and writes the product model. |
| **Branch delta** | The events that exist on your branch but not on the base branch — that is, the product change you are proposing. |
| **Reconciliation** | A check that your branch's events still apply cleanly to the latest state of the base branch. |

The product is structured as:

```text
Product → Capability → Feature → Requirement → Acceptance Criterion → Test
```

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) 24 or later (CI uses Node 24)
- npm
- Git

### Install

```bash
git clone https://github.com/richardthombs/product-factory.git
cd product-factory
npm install
```

### Check everything works

```bash
npm test          # run the test suite
npm run rebuild   # validate all events and regenerate product-model/
```

`npm run rebuild` should report success and leave `product-model/` unchanged.

> **Windows:** `.gitattributes` makes Git check out `product-model/` and the hook scripts with Unix line endings, to match what the tools write. If you cloned before that rule was added, refresh those files once so a rebuild doesn't mark every generated file as changed: delete the `product-model/` folder, then run `git checkout -- product-model`.

### Local merge checks

`npm install` also switches on the repository's Git hooks for your clone (it sets `core.hooksPath` to `.githooks`). Before you push to, or merge into, `main`, Git will then run the tests, rebuild the model, check that the committed model is up to date, and check for conflicts with the latest `main`. See [`docs/local_git_hooks.md`](docs/local_git_hooks.md).

To switch them off: `git config --unset core.hooksPath`.

### Explore the current product

Start with [`product-model/project.md`](product-model/project.md), a single readable document showing every capability, feature, requirement, acceptance criterion and test. The YAML files under `product-model/` hold the same information in a machine-friendly form, and `product-model/indexes/` holds summary views such as the traceability matrix.

Or browse it in the review UI:

```bash
npm run review-ui   # then open http://127.0.0.1:5180/
```

The review UI builds the model straight from the event files, so it includes events that haven't been rebuilt into `product-model/` yet. The left panel shows the whole hierarchy. Select any item to see, on the right, its details, the full tree below it with complete text, and a changelog of every event that affected it, newest first. Labels such as **Shaping**, **In delivery** and **Untested** explain themselves when you hover over them or tab to them. Use `--port` to change the port and `--events-root` to point at a different events folder.

The **Work packages** tab, beside **Product model**, shows the delivery work planned with the work package commands. The list gives each work package's status (not started, in progress, done or delivered, with a padlock once it is locked), how many of its deliverables are done, and its test status; its size is in its details, which also give each deliverable's status, reason and the commit and runs that showed it done, and for a delivered work package the commit and runs it was delivered with. A deprecated deliverable is shown as Deprecated with its reason, and left out of the count. Select one to see its brief, formatted from Markdown; the work packages it depends on, those that depend on it and those it refers to for context; its deliverables, with what done means for tasks and owner actions; and its changelog, including deliverables added and moved. Each acceptance criterion in a deliverable shows how it is to change, with words removed and added since its starting point marked, and choosing its id opens it in the product model. When a criterion has changed since it was planned, it, its deliverable and its work package are marked **Out of date**, and the criterion shows how it changed and names `update-deliverable-criterion`. In the other direction, an acceptance criterion's details in the product model name the deliverable and work package it is planned in, and choosing either opens that work package.

The **Branch delta** tab shows what the current branch has changed since it left main. It compares with `origin/main` when that exists and the local `main` otherwise, naming the branch and the merge-base commit it used; the merge-base is where the branch left main, so changes made on main since then are not shown. A change is any product event on the branch that was not there at the merge-base, whatever time it records. Like the product model tab, it has a tree on the left, starting with capabilities expanded and features and work packages collapsed, and details on the right:

- The tree holds each entity the branch added, changed, moved, deprecated or gave a new status, labelled with how it changed, under the parents needed to place it; parents shown only for that are greyed. Below them, a **Work packages** group lists the work packages the branch added, changed or delivered, and the deliverables it added, changed, moved, deprecated or gave a new status, each with a short note of what changed, such as which criteria were added or removed.
- Selecting an item shows its details as the other tabs do, but beneath it only what the branch added or modified, and the parents on the way to it, each with its labels. Each changed entity also shows what the branch did to it: a changed name, description or text at the merge-base and on the branch, with removed words struck through and added words marked; where it was before it moved; or why it was deprecated. A deliverable is shown in its work package's details. A link at the top opens the item in its own tab.
- With no changes, the tab says so; when only work packages changed, it says the product itself has not changed. When neither `origin/main` nor `main` exists, it says which branches it looked for.

Above the tree, it says whether the branch reconciles cleanly with the base branch's latest commit, as `reconcile-events` would, or lists each conflict; a conflicting entity is flagged **Conflict**, and its details give the revision the branch expected, the one the base branch has, and the base branch's events that changed it. It also counts the changed acceptance criteria that are not planned: those in no unfinished deliverable, and not delivered as they are now. Each is flagged **Not planned**, and a changed criterion's details name the deliverable and work package it is planned or was delivered in.

It keeps up by itself: a commit, rebase, `git checkout` or fetch that moves `HEAD`, the current branch, `main` or `origin/main` brings a new delta and reconciliation without a reload.

The page updates by itself, without reloading, whenever a command adds product events, a test run finishes or `npm run fetch-test-results` imports runs. **Live** in the top corner shows that updates are arriving. It also updates when Git moves `HEAD`, the current branch, `main` or `origin/main`, as a commit, rebase, `git pull`, `git checkout` or fetch does. Other changes that don't come from the commands, such as editing an event file by hand, aren't announced, so press **Refresh** to see them. If new events make the event stream invalid, the page keeps showing the last valid model under a banner listing the errors.

Updates travel over a local channel for each repository folder: a named pipe on Windows, or a socket file in the temporary folder on macOS and Linux. The review server listens on it, and the commands, the test reporter and `fetch-test-results` send a one-line message after they finish. If no review server is running, they carry on without waiting more than 200 milliseconds. If you start a second review server for the same folder, it receives updates through the first.

The **Todos** tab shows the todo list: reminders you don't want to forget but aren't ready to work on, kept outside the product model (see [Keep a todo list](#keep-a-todo-list)). Like the other tabs, it has a tree on the left, listing each todo's id and title in Open, Done and Dropped groups, with Open expanded and the others collapsed, and on the right the selected todo, its body formatted from Markdown. **Add todo**, above the tree, opens an editor on the right for a new todo's title and body. On the selected todo's title line, **Change** opens the same editor with its title and body, and the other buttons complete, drop, reopen or recover it: each todo offers only what its status allows. Each change runs the todo command's own code, so a refused change, such as an empty title, shows the command's reason. The page can change todos only when the review server listens on a loopback address, as it does by default; it accepts changes only from its own pages, checked by the `Host` and `Origin` headers as for MCP. On any other address the tab only shows the list.

### Query the product model from an AI agent (MCP)

The review server also serves an [MCP](https://modelcontextprotocol.io) server at `/mcp`, using Streamable HTTP, on the same port. It prints the address when it starts:

```text
Product model review UI running at http://127.0.0.1:5180/
MCP server running at http://127.0.0.1:5180/mcp
```

Add that address to your agent as an HTTP MCP server. For example, in VS Code's `.vscode/mcp.json`:

```json
{ "servers": { "product-factory": { "type": "http", "url": "http://127.0.0.1:5180/mcp" } } }
```

or with Claude Code: `claude mcp add --transport http product-factory http://127.0.0.1:5180/mcp`.

| Tool | What it does |
|---|---|
| `get_entity` | Returns one entity by id, such as `FEAT-014`: its name, description or text, the ids of its parents and children, its recorded status, its test status on each platform, whether and why it is deprecated, and every change to it. It also returns work packages, such as `WP-003`, with their status, size, links, whether they are out of date and, once delivered, the commit and test runs recorded; and deliverables, such as `DEL-012`, with their status and reason, kind, what done means, the evidence recorded when done and the acceptance criteria they deliver. Both have a test status worked out from the tests under their criteria. |
| `list_entities` | Lists the entities of one type in id order, a page at a time, optionally only those beneath a given entity, or with a given recorded status or test status. Deprecated entities are left out unless `include_deprecated` is true. The types include `work_package` and `deliverable`; list a work package's deliverables with `beneath`, and either by status, such as `delivered` or `in_progress`. |
| `search` | Finds entities whose name, description or text contains every word of a query, in any order and ignoring case; a word may be part of a longer word, so `move` finds "moved". Entities whose name contains every word come first. Each result gives the id, type, parent ids and an extract with the matching words marked. Optionally only some types; deprecated entities only when asked. |

There is also one tool for each command that creates, changes, moves or deprecates an entity or sets a status, named as the command with underscores: `create_feature`, `change_requirement`, `move_test`, `deprecate_acceptance_criterion`, `set_feature_status` and so on. Each takes the command's options as arguments, with underscores (`--acceptance-criterion` becomes `acceptance_criterion`, and a flag becomes true or false), runs the command's own code, and so writes the same event, with the same checks and refusals, and rebuilds `product-model/`. Every change is recorded as made by an agent, named by `actor_id` when given. Changes are made one at a time, and open review pages update straight away. The review server writes to the configured folders, or to those given by `--events-root` and `--model-root`.

For the todo list there is `list_todos`, which lists the open todos, or those with the `status` given, and one tool for each todo command: `add_todo`, `change_todo`, `complete_todo`, `reopen_todo`, `drop_todo` and `recover_todo`. Like the other change tools, they run the commands' own code and are offered only on a loopback address.

The tools answer from one projection that the server keeps in memory and shares with the page. Before each answer it checks, in a few milliseconds, whether any event file, test result, the configuration or Git's checked-out branch has changed, and rebuilds only if something has, so answers always reflect the files on disk, including after a `git pull` or `git checkout`.

The server keeps no sessions. It refuses, with status 403, any request whose `Host` header, or `Origin` header when there is one, names anything other than a loopback address or the address it listens on, so a web page cannot reach it through DNS rebinding. When it listens on any other address than a loopback one, for example with `--host 0.0.0.0`, it offers only the tools that read the product model, and says so when it starts.

## A worked example

Propose a new feature on a branch, then check it before merging:

```bash
git switch -c feature/export-markdown

# 1. Look at existing capabilities to choose a parent
cat product-model/indexes/capability-map.yaml

# 2. Add the feature, then a requirement, then an acceptance criterion,
#    using the ids each command prints
npm run create-feature -- \
  --capability CAP-001 \
  --name "Export requirements to Markdown" \
  --description "Exports structured requirements as Markdown."
npm run create-requirement -- \
  --feature FEAT-012 \
  --description "The system shall export generated requirements as Markdown."
npm run create-acceptance-criterion -- \
  --requirement REQ-034 \
  --text "Given a generated requirement set, when the user exports to Markdown, then a Markdown document is returned."

# 3. See what your branch changes compared with main
npm run branch-delta -- --base main

# 4. Turn that change into implementation work packages
npm run derive-work-packages -- --base main

# 5. Record a test scenario for an acceptance criterion, then put its
#    [TEST-nnn] marker in the name of the test that implements it
npm run create-test -- \
  --acceptance-criterion AC-035 \
  --description "Export a requirement set and check the Markdown headings."

# 6. Before merging, check nothing on main conflicts with your change
git fetch origin
npm run reconcile-events -- --base origin/main
```

Every command that creates an event picks the next free IDs for you and regenerates `product-model/`. Commit the new event files and the regenerated model together.

## Commands

Run from anywhere in the repository. Arguments after `--` are passed to the tool. The folders each command uses can be moved in `product-factory.config.json` (see [docs/configuration.md](docs/configuration.md)).

**Create**

| Command | What it does |
| --- | --- |
| `npm run create-product` | Create the product (only when there are no events yet) |
| `npm run create-capability` | Add a capability |
| `npm run create-feature` | Add a feature to an existing capability |
| `npm run create-requirement` | Add a requirement to an existing feature |
| `npm run create-acceptance-criterion` | Add an acceptance criterion to an existing requirement |
| `npm run create-test` | Record a test scenario for an acceptance criterion |

**Change**

| Command | What it does |
| --- | --- |
| `npm run change-product` | Change the product's name, description or both |
| `npm run change-capability` | Change a capability's name, description or both |
| `npm run change-feature` | Change a feature's name, description or both |
| `npm run change-requirement` | Change a requirement's description |
| `npm run change-acceptance-criterion` | Change an acceptance criterion's text |
| `npm run change-test` | Change a test scenario's description |
| `npm run move-feature` | Move a feature to a different capability |
| `npm run move-requirement` | Move a requirement, with its acceptance criteria and test scenarios, to a different feature |
| `npm run move-acceptance-criterion` | Move an acceptance criterion, with its test scenarios, to a different requirement |
| `npm run move-test` | Move a test scenario to a different acceptance criterion |
| `npm run deprecate-feature` | Mark a feature as deprecated, keeping its history |
| `npm run deprecate-requirement` | Mark a requirement as deprecated, keeping its history |
| `npm run deprecate-acceptance-criterion` | Mark an acceptance criterion as deprecated, keeping its history |
| `npm run deprecate-test` | Mark a test scenario as deprecated, keeping its history |
| `npm run set-feature-status` | Change a feature's readiness status |
| `npm run set-capability-status` | Change a capability's readiness status |

**Plan and deliver**

| Command | What it does |
| --- | --- |
| `npm run create-work-package` | Add a work package: a brief, in Markdown, for one piece of delivery work |
| `npm run change-work-package` | Change a work package's name, brief or size |
| `npm run add-work-package-dependency`, `remove-work-package-dependency` | Make a work package depend on another, or stop it |
| `npm run add-work-package-context`, `remove-work-package-context` | Make a work package refer to another for context, or stop it |
| `npm run create-deliverable`, `change-deliverable`, `move-deliverable` | Add, change or move a deliverable: a group of acceptance criteria, a task or an owner action |
| `npm run add-deliverable-criterion`, `remove-deliverable-criterion`, `move-deliverable-criterion` | Plan an acceptance criterion in a deliverable, recording where its work starts from and what it must reach |
| `npm run update-deliverable-criterion` | Bring a planned criterion up to date after it changed |
| `npm run set-deliverable-status` | Set a deliverable to not started, in progress or done |
| `npm run deprecate-deliverable` | Retire a deliverable that is no longer wanted, keeping its history |
| `npm run deliver-work-package` | Record a work package as delivered, which locks it |

A deliverable moves from not started to in progress to done, in either direction, with `set-deliverable-status`. Done records the current commit, so commit first; a criteria deliverable can be done only when local test runs show every test scenario under its criteria passing, and the runs used are recorded too. Results from CI never block it; rewording a criterion or scenario makes its results need a re-run. A work package's status is worked out from its deliverables, leaving out deprecated ones. When they are all done, `deliver-work-package` checks the tests again and records it as delivered, with the commit and runs, on any branch. A delivered work package and its deliverables are locked: no command can change them, though other work packages can still depend on them, and their criteria can be planned again in new deliverables, starting from what was delivered.

**Keep a todo list**

| Command | What it does |
| --- | --- |
| `npm run add-todo` | Add an open todo with `--title`, and optionally a Markdown body with `--body` or `--body-file` |
| `npm run change-todo` | Change a todo's title or body, or remove its body with `--no-body`, whatever its status |
| `npm run complete-todo`, `reopen-todo` | Mark an open todo as done, or a done one as open again |
| `npm run drop-todo`, `recover-todo` | Drop an open todo that no longer needs doing, or make a dropped one open again |
| `npm run list-todos` | List the open todos, or every todo and its status with `--all` |

**Validate, generate and compare**

| Command | What it does |
| --- | --- |
| `npm run validate-events` | Check every event file against its schema and the repository's rules |
| `npm run project-model` | Regenerate `product-model/` from events |
| `npm run rebuild` | Validate and regenerate in one step, including `TODO.md` from the todo events — run this after any change |
| `npm run check -- --base main` | Check that the events are valid, the committed model is up to date, the todo events are valid and `TODO.md` is up to date, and the events reconcile with a base branch; changes nothing |
| `npm run init` | Add Product Factory to another Git repository (`product-factory init` once the package is installed there) |
| `npm run branch-delta -- --base main` | Report the product change on this branch compared with the base |
| `npm run derive-work-packages -- --base main` | Group the branch delta into implementation work packages |
| `npm run reconcile-events -- --base main` | Fail if branch events conflict with newer changes on the base |
| `npm test` | Run the test suite; marked tests report their results to `test-events/` |
| `npm run test-results` | Summarise the latest test results for every TEST, acceptance criterion and feature |
| `npm run record-test-run` | Record one test run's outcomes from a runner outside vitest, in the same format the reporter writes |
| `npm run fetch-test-results` | Copy test runs from the sources in `product-factory.config.json`, such as CI artifacts, into `test-events/` |
| `npm run review-ui` | Browse the product model and the latest test results in a web browser at `http://127.0.0.1:5180/`, and query them from an AI agent through MCP at `http://127.0.0.1:5180/mcp` |

Full options and examples for each command are in [`product-tools/README.md`](product-tools/README.md). Reports from `branch-delta`, `derive-work-packages` and `reconcile-events` are written to the git-ignored `branch-delta/` folder.

### Keep a todo list

The todo list holds reminders you don't want to forget but aren't ready to work on, without adding them to the product model. Each todo has a title, an optional Markdown body, and a status: open, done or dropped. A done todo can be reopened, and a dropped one recovered.

Todos are event-sourced like the product, but in a store of their own: the `todo-events/` folder, committed with the branch, which the product events never read. So todos never change the product model, the branch delta or reconciliation. Each todo command writes one todo event and regenerates `TODO.md` at the repository root, the todo list with its Open, Done and Dropped sections; `rebuild` regenerates it too, and `check` fails when the committed one is out of date. A repository with no todo events has no `TODO.md`. Both places can be moved in `product-factory.config.json` (see [docs/configuration.md](docs/configuration.md)).

### Test results from other platforms

Each test run records the operating system it ran on, and results from different platforms are never combined. This repository's `product-factory.config.json` declares Linux, Windows and macOS, so every node in the review UI shows an icon for each: green when all the tests beneath it passed on that platform, yellow when some did and red when none did. Hover over an icon to see the numbers. CI runs the tests on all three.

To bring CI results to your machine, set `GITHUB_TOKEN` to a GitHub token that can read this repository's Actions artifacts, then run `npm run fetch-test-results`. It fetches the results for the commit you have checked out. Every setting, and how to use a shared folder instead of GitHub, is described in [`docs/configuration.md`](docs/configuration.md).

### Recording results from any runner

The `ProductTestReporter` records runs of vitest. Scenarios that run under another runner — a `node:test` suite in a plugin, say — can record their marked tests' outcomes in exactly the same format, through either of two supported surfaces.

The **`record-test-run` command** reads one JSON document of outcomes from standard input, or from a file with `--file`, and writes the run to `test-events/`, naming the framework that ran:

```bash
echo '{"framework":"node:test","results":[{"testId":"TEST-001","status":"passed","durationMs":12,"name":"plans.test.ts > keeps a plan [TEST-001]"}]}' | npx product-factory record-test-run
```

Each entry of `results` needs `testId` (a TEST id such as `TEST-001`) and `status` (`passed`, `failed` or `skipped`); `durationMs` defaults to 0, and `name`, `message` and `flaky` are optional. `framework` is any non-empty string. The command records what it is given and never consults the product model, so it works before the model knows the scenarios; matching happens when the results are read.

The **`./recorder` package export** is the programmatic surface, and needs nothing from vitest:

```js
import { TestRunWriter } from "@richardthombs/product-factory/recorder";

const writer = TestRunWriter.start({ framework: "node:test" }); // writes test-events/<run_id>.jsonl
writer.testStarted("TEST-001", "plans.test.ts > keeps a plan [TEST-001]");
writer.testFinished({ testId: "TEST-001", status: "passed", durationMs: 12 });
writer.finish(120);
```

Under `node:test`, start a writer per file and finish one result per marked test. Everything downstream — the projections, coverage and the delivery done-gate — treats these results exactly as vitest-recorded ones, and `npm run test-results` reports the framework of each run.

## Repository layout

```text
product-events/   Event history — the source of truth (product-events/YYYY/MM/DD/EVT-*.yaml)
product-model/    Generated current-state model — read it, never edit it
todo-events/      Todo event history, apart from the product (created by the first todo command)
TODO.md           Generated todo list — read it, never edit it
product-tools/    TypeScript command-line tools and their tests
product-ui/       Web UI for reviewing the product model (React renderer and local server)
bin/              The product-factory command of the package (npm run build compiles into dist/)
docs/             Design notes, specifications and workflow guides
product-factory.config.json  Optional settings: expected platforms and test result sources
.githooks/        Git hooks that gate pushes and merges to main (enabled by npm install)
.github/          CI and release workflows
.agents/skills/    Agent skills for working on this repository, such as plan-work-packages
compatibility-fixtures/  Product histories written by earlier releases, which every release must still read
```

## Licence

Product Factory is free software under the GNU General Public License, version 3 or later ([`LICENSE`](LICENSE)). The vitest reporter, which other repositories add to their tests, and the modules it uses are under the GNU Lesser General Public License, version 3 or later ([`COPYING.LESSER`](COPYING.LESSER)), so a repository under any licence can use it. The JSON Schemas, and the files Product Factory will write into other repositories, are under MIT No Attribution ([`LICENSE-MIT-0`](LICENSE-MIT-0)). Each source file states its licence in its first lines.

## Releasing

Releases are published to npm by a workflow when a version tag is pushed; see [RELEASING.md](RELEASING.md).

## Further reading

- [`docs/product_change_and_delivery_workflow.md`](docs/product_change_and_delivery_workflow.md) — the end-to-end workflow for proposing and delivering product changes
- [`docs/agentic_product_model_markdown.md`](docs/agentic_product_model_markdown.md) — the thinking behind the product model
- [`docs/entity_event_versioning_and_reconciliation.md`](docs/entity_event_versioning_and_reconciliation.md) — how conflicting changes are detected
- [`AGENTS.md`](AGENTS.md) — rules and workflows for AI agents working in this repository
- [`CONTRIBUTORS.md`](CONTRIBUTORS.md) — how the code is organised and how to change it
