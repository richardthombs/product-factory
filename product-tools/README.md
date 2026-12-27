# Product Tools

Initial tooling for the event-sourced product model vertical slice.

Related references:

- `docs/product_change_and_delivery_workflow.md`
- `docs/product_evolution_tooling_plan.md`
- `product-tools/IMPLEMENTATION_CHECKLIST.md`

## Commands

From the repository root, or any folder inside it:

```bash
npm install
npm run validate-events
npm run project-model
npm run reconcile-events -- --base main
npm run rebuild
```

Every command is also a sub-command of the single `product-factory` command that the package `@richardthombs/product-factory` provides, with the same options and exit codes: `npm run create-capability -- --name …` here is `product-factory create-capability --name …` in a repository that installs the package. `product-factory --help` lists the sub-commands, `product-factory <sub-command> --help` lists a sub-command's options, and an option a sub-command does not know is refused. `product-factory --version` prints the package version on its first line and the newest event format version on its second. To try it from this repository, run `npm run build`, then `node bin/product-factory.js --help`. `product-factory review` serves the review UI from the files built into the package, on port 5180 unless `--port` says otherwise, and stops with a message naming the port if another program is already using it.

Each command finds the repository root by walking up to the nearest folder containing `product-factory.config.json`, `product-events` or `.git`, and uses the folders that file names, or the defaults (`product-events`, `product-model`, `test-events` and `branch-delta`). The `--events-root` and `--model-root` options take precedence. See [`docs/configuration.md`](../docs/configuration.md).

Local Git hook setup for gating merges to `main` is documented in:

- `docs/local_git_hooks.md`

The hooks are enabled automatically by `npm install` (via the npm `prepare` script). To enable them manually:

```bash
git config core.hooksPath .githooks
```

You can also validate or project a different event folder:

```bash
npm run validate-events -- ./product-events
npm run project-model -- ./product-events ./product-model
```

Every event records the event format version it was written in, as `format_version`. Events without it are version 1. If an event has a newer format version, or a type this release does not know, every command stops, names the event and what it does not recognise, and asks you to upgrade Product Factory. The review UI shows the same message instead of the model.

To run the full local workflow:

```bash
npm run rebuild
```

To report the product events unique to the current branch relative to a base branch:

```bash
npm run branch-delta -- --base main
```

To reconcile branch-only events against the latest accepted entity revisions on a base branch:

```bash
npm run reconcile-events -- --base main
```

What the helper does in its current version:

- loads product events from the current working tree
- loads product events from the base branch: accepted events are never changed, so those that existed when the current branch left the base branch are read from the working tree, and only the events the base branch has gained or changed since then are read from Git, in one batch. The time this takes does not grow with the number of events.
- stops with an error naming any event file that existed when the current branch left the base branch and has since been changed or removed, because accepted events must not be changed
- validates both event streams
- derives entity-specific revisions and last accepted entity event ids by deterministic replay
- replays branch-only events against the latest base state
- fails when any branch event precondition no longer matches the relevant entity state on the base branch
- fails when a branch event would break a rule once applied on top of the base branch, such as an acceptance criterion in two deliverables or a loop of work package dependencies, naming the rule
- writes gitignored reconciliation artifacts under `branch-delta/` by default

Important concurrency semantics:

- `expected_last_entity_event_id` means the most recent accepted event that affected that specific entity
- it does not mean the most recent event anywhere in the full event stream

To derive deterministic implementation work packages from the current branch delta:

```bash
npm run derive-work-packages -- --base main
```

What the helper does in its current version:

- loads product events from the current working tree
- loads product events from the base branch using Git
- validates both event streams
- reports branch-only product events in YAML by default
- summarizes changed entities by type and change kind
- infers high-level change categories such as `extend`, `refine`, `reshape`, `deprecate`, `verify`, and `readiness`

To create the initial product in an empty event store:

```bash
npm run create-product -- \
  --name "Product Factory" \
  --description "Event-sourced product knowledge system for agent-driven software delivery."
```

To propose a new capability:

```bash
npm run create-capability -- \
  --name "Specify product behaviour" \
  --description "Enables users to define expected product behaviour clearly and testably."
```

To propose a new feature under an existing capability:

```bash
npm run create-feature -- \
  --capability CAP-001 \
  --name "Export requirements to Markdown" \
  --description "Exports structured requirements as Markdown."
```

The feature starts with no requirements.

These commands determine the next `PROD-*`, `CAP-*`, `FEAT-*`, `REQ-*`, `AC-*`, and `EVT-*` ids automatically and then rebuild `product-model/`.

To add a requirement to an existing feature:

```bash
npm run create-requirement -- \
  --feature FEAT-001 \
  --description "The system shall preserve heading structure when exporting requirements as Markdown."
```

What the helper does:

- verifies the feature exists
- allocates the next `REQ-*` id
- writes one `RequirementAdded` event
- rebuilds `product-model/`

The requirement starts with no acceptance criteria; add each with `create-acceptance-criterion`.

To add one acceptance criterion to an existing requirement:

```bash
npm run create-acceptance-criterion -- \
  --requirement REQ-001 \
  --text "Given requirement content with tables, when it is exported to Markdown, then the table structure is preserved."
```

It verifies the requirement exists and has no criterion with the same text, allocates the next `AC-*` id, writes one `AcceptanceCriterionAdded` event recording the requirement's current revision (so `reconcile-events` reports it as stale if the requirement changes on the base branch first), and rebuilds `product-model/`.

To change the name, the description or both of the product, a capability or a feature:

```bash
npm run change-product -- --description "Event-sourced product knowledge system."
npm run change-capability -- --capability CAP-001 --name "Specify product behaviour"
npm run change-feature -- \
  --feature FEAT-001 \
  --description "Reports the net product delta between a working branch and a base branch."
```

What the helpers do:

- verify the product, capability or feature exists
- record only the values given that differ from the current ones, and stop, saying nothing would change, if none does
- allocate the next `EVT-*` id
- write a `ProductChanged`, `CapabilityChanged` or `FeatureChanged` event
- rebuild `product-model/`

To change an existing requirement description:

```bash
npm run change-requirement -- \
  --requirement REQ-001 \
  --description "The system shall preserve heading structure when exporting generated requirements as Markdown."
```

What the helper does:

- verifies the requirement exists
- allocates the next `EVT-*` id
- writes a `RequirementChanged` event
- rebuilds `product-model/`

To change an existing acceptance criterion text:

```bash
npm run change-acceptance-criterion -- \
  --acceptance-criterion AC-001 \
  --text "Given exported Markdown with headings, when it is opened in a Markdown viewer, then the heading structure is preserved."
```

What the helper does:

- verifies the acceptance criterion exists
- allocates the next `EVT-*` id
- writes an `AcceptanceCriterionChanged` event
- rebuilds `product-model/`

To move an existing feature to another capability:

```bash
npm run move-feature -- \
  --feature FEAT-001 \
  --capability CAP-002
```

What the helper does:

- verifies the feature exists
- verifies the target capability exists
- allocates the next `EVT-*` id
- writes a `FeatureMovedToCapability` event
- rebuilds `product-model/`

To move an existing requirement, with its acceptance criteria and test scenarios, to another feature:

```bash
npm run move-requirement -- \
  --requirement REQ-001 \
  --feature FEAT-002
```

What the helper does:

- verifies the requirement and the target feature exist, and that the requirement is not already in that feature
- allocates the next `EVT-*` id
- writes a `RequirementMovedToFeature` event; every id stays the same
- rebuilds `product-model/`

To move an acceptance criterion, with its test scenarios, to another requirement, or a test scenario to another acceptance criterion:

```bash
npm run move-acceptance-criterion -- \
  --acceptance-criterion AC-001 \
  --requirement REQ-002

npm run move-test -- \
  --test TEST-001 \
  --acceptance-criterion AC-002
```

Each verifies the entity and its target exist, that the entity is not already there, and that neither is deprecated, then writes one `AcceptanceCriterionMovedToRequirement` or `TestMovedToAcceptanceCriterion` event and rebuilds `product-model/`. Every id stays the same, so a moved test keeps its `[TEST-nnn]` marker and its results, which then count towards its new parent.

To deprecate an existing feature:

```bash
npm run deprecate-feature -- \
  --feature FEAT-001 \
  --reason "Replaced by a new workflow."
```

What the helper does:

- verifies the feature exists
- allocates the next `EVT-*` id
- writes a `FeatureDeprecated` event
- rebuilds `product-model/`

To deprecate a requirement, an acceptance criterion or a test scenario that no longer applies:

```bash
npm run deprecate-requirement -- --requirement REQ-001 --reason "Covered by REQ-020."
npm run deprecate-acceptance-criterion -- --acceptance-criterion AC-001 --reason "No longer wanted."
npm run deprecate-test -- --test TEST-001 --reason "Checked by hand now."
```

What they do:

- verify the entity exists and is not already deprecated, directly or because the requirement or acceptance criterion above it is
- allocate the next `EVT-*` id
- write a `RequirementDeprecated`, `AcceptanceCriterionDeprecated` or `TestDeprecated` event
- rebuild `product-model/`, where the entity's file shows `deprecated: true` and `deprecated_reason`

A deprecated entity, and everything beneath it, stays in the model and its history, but no longer counts towards coverage or test status, and the commands refuse to add beneath it, change it or move it. Deprecation is final: to bring something back, create a new one. `test-results` lists results still reported for a deprecated scenario, so its test code can be removed.

To update feature readiness state:

```bash
npm run set-feature-status -- \
  --feature FEAT-001 \
  --status implementation_ready \
  --reason "Specification is complete and ready for delivery."
```

What the helper does:

- verifies the feature exists
- allocates the next `EVT-*` id
- writes a `FeatureStatusChanged` event
- rebuilds `product-model/`

To update capability readiness state:

```bash
npm run set-capability-status -- \
  --capability CAP-001 \
  --status scoped \
  --reason "Capability boundaries and first feature slices are defined."
```

What the helper does:

- verifies the capability exists
- allocates the next `EVT-*` id
- writes a `CapabilityStatusChanged` event
- rebuilds `product-model/`

To record a test scenario for an acceptance criterion:

```bash
npm run create-test -- \
  --acceptance-criterion AC-008 \
  --description "Record a test scenario; one TestCreated event is written and no source file changes."
```

What the helper does:

- verifies the acceptance criterion exists and has no scenario with the same description
- allocates the next `TEST-*` id and `EVT-*` id
- writes a `TestCreated` event with `test_id`, `acceptance_criterion_id` and `description`
- never reads or changes source code
- rebuilds `product-model/`

The test that implements the scenario names its TEST id in square brackets, for example `it("exports headings [TEST-071]", …)`. `ProductTestReporter` (`src/testResults/vitestReporter.ts`) writes the results of marked tests to the git-ignored `test-events/` folder, in the format defined by `schemas/test-result-event.v1.schema.json`. The folder is disposable: delete it or any run files to reclaim space, and only the results they held are forgotten.

To reword a scenario without changing its TEST id:

```bash
npm run change-test -- --test TEST-071 --description "A clearer description."
```

This verifies the test exists and writes a `TestChanged` event. A new description also makes the scenario's earlier results stop counting until it runs again (see below); changing only its excluded platforms does not.

A scenario that cannot apply to some platform, such as a test of Unix socket files on Windows, can exclude it. Give `--exclude-platform windows` (repeatable) to `create-test`, or to `change-test` to replace a scenario's exclusions; `change-test --no-excluded-platforms` makes it apply everywhere again. An excluded test counts towards nothing on that platform, results it reports there are ignored, and the review UI shows that platform as not applicable, with a grey icon. The test code should still skip itself there.

To see the latest results:

```bash
npm run test-results
```

This reads `test-events/` and works out each test's last result and last pass on each platform. Every node in the product tree then gets, for each platform, a count of the tests beneath it and of those whose latest outcome there is a pass: all passed, some passed or none passed. A failure, an incomplete run, a skip or no run at all counts as not passed. Results from different platforms are never combined. A node with no tests beneath it is No tests, and one with some tests but at least one acceptance criterion without any is also marked Partial coverage. Stale, flaky, skipped and running results are labelled in a test's own details, not carried up. Deprecated features and capabilities are left out. A result is stale when its acceptance criterion changed in a commit after the one the result came from; Stale is only a label. Rewording a scenario with `change-test`, or its acceptance criterion with `change-acceptance-criterion`, writes a `results_invalidated` test result event to `test-events/`, naming the scenarios that are not deprecated: their earlier results, local or imported, then show as Needs re-run on every platform and count as not passed, until a later result arrives on that platform. It is a test result event, not a product event, and the next run clears it without a commit. For each platform, the report counts tests by outcome and names the features recorded as `implemented` whose tests have not all passed there. `verified` is never a recorded status. It writes nothing. Use `--test-events-dir` or `--events-root` to read other folders.

Each run records the operating system it ran on (`linux`, `windows` or `macos`), its processor architecture and its runtime. If `product-factory.config.json` declares platforms, every node is counted on each of them, runs on other platforms are ignored and counted in the report, and results from runs that recorded no platform count on every declared platform. Without declared platforms, a node is counted only on the platforms that ran its tests, results without a platform appear as `unrecorded`, and a node whose tests have never run anywhere is Never run. In the review UI, each platform is an icon coloured green, yellow or red, with the numbers in its tooltip. See [`docs/configuration.md`](../docs/configuration.md).

To copy test runs from the sources listed in `product-factory.config.json`, such as a shared folder or GitHub Actions artifacts:

```bash
npm run fetch-test-results
```

Runs are copied unchanged into `test-events/imported/<source name>/`, once each. Files that are not valid run files are skipped and reported. A GitHub Actions source fetches the artifacts kept by runs of the configured workflow for the checked-out commit, using the token in the environment variable the configuration names. If any source fails, the others are still fetched and the command exits with code 1.

Each run is labelled with the branch it ran on. A pull request's CI run is labelled with the pull request's branch, even though it tests that branch merged into `main`. After merging, wait for the CI run that the push to `main` starts, then fetch again so that `main` has its own results.

### Recording results from a runner outside vitest

Consumers whose scenarios do not run under vitest — notably `node:test` suites in plugins — record their marked tests' outcomes in the same event format through either of two surfaces, and the projections, coverage and delivery done-gate treat the results exactly as vitest-recorded ones. Each run's `test-results` report names the framework it recorded, or `(not recorded)` when it recorded none.

The `record-test-run` command reads one JSON document of outcomes from standard input, or from a file with `--file`, and writes the run to the test events folder. Its only option is `--file`; like the other commands it finds the test events folder from the current folder, honouring `PRODUCT_TEST_EVENTS_DIR`.

```bash
npm run record-test-run -- --file outcomes.json
echo '{"framework":"node:test","results":[{"testId":"TEST-001","status":"passed","durationMs":12}]} ' | npm run record-test-run
```

The document is one JSON object: `framework` is optional and any non-empty string naming the framework that ran, and `results` is a list of outcomes. Each outcome needs `testId`, which must look like a TEST id such as `TEST-001`, and `status`, one of `passed`, `failed` or `skipped`; `durationMs` defaults to 0, and `name`, `message` and `flaky` are optional. A malformed document — bad JSON, a missing or unrecognisable TEST id, an unknown status — fails with a message naming every problem and writes nothing. The command never consults the product model: it records what it is given, and results are matched to scenarios when the projection reads them, so it works before the model knows the scenarios.

The package's `./recorder` export is the same surface in code, and imports nothing from vitest: it exports `TestRunWriter` with its `StartTestRunOptions`, `FinishTestOptions` and `GitContext` types, `resolveTestEventsDir`, and the `TEST_ID_MARKER`, `TEST_ID_PATTERN` and `markedTestIds` helpers. A consumer without vitest installed can import and type-check against it:

```js
import { TestRunWriter, markedTestIds } from "@richardthombs/product-factory/recorder";

const writer = TestRunWriter.start({ framework: "node:test" }); // writes test-events/<run_id>.jsonl
for (const testId of markedTestIds(test.name)) {
  writer.testStarted(testId, test.name);
  writer.testFinished({ testId, status: result.state, durationMs: result.durationMs });
}
writer.finish();
```

### Work packages

A work package is a brief for one piece of delivery work, handed to one person or agent. Work packages are recorded by events in the same folder as the product model's, but they sit outside its tree: their events never change a product entity or its revision.

```bash
npm run create-work-package -- \
  --name "Work packages and links" \
  --brief "Introduce work packages as a new kind of entity." \
  --size medium

npm run change-work-package -- --work-package WP-001 --size large
```

`create-work-package` allocates the next `WP-*` id and writes a `WorkPackageAdded` event. `--size` is optional and must be `small`, `medium` or `large`. `change-work-package` takes `--name`, `--brief`, `--size` or more than one, records only the values that differ, and writes a `WorkPackageChanged` event; it stops, explaining that nothing would change, when they all match. Both commands take `--brief-file FILE` in place of `--brief`, for a brief of more than one line: on Windows, `npx` cuts an argument off at its first line break. Windows line endings in the file become plain line breaks.

One work package can depend on another, which must be finished first, or refer to another for context, such as a design they share, without depending on it:

```bash
npm run add-work-package-dependency -- --work-package WP-002 --depends-on WP-001
npm run add-work-package-context -- --work-package WP-002 --context WP-001
npm run remove-work-package-dependency -- --work-package WP-002 --depends-on WP-001
npm run remove-work-package-context -- --work-package WP-002 --context WP-001
```

Each writes one `WorkPackageDependencyAdded`, `WorkPackageContextAdded`, `WorkPackageDependencyRemoved` or `WorkPackageContextRemoved` event, recorded against the work package that depends or refers. They refuse a link from a work package to itself, a link it already has or does not have, and a dependency that would make a loop, naming the work packages in it. `validate-events` checks the same rules, however the events were written.

A work package holds deliverables of three kinds: `criteria`, a group of acceptance criteria to implement; `task`, work with no specification behind it; and `owner-action`, something only a person can do. A task or an owner action says what done means; a criteria deliverable is done when its criteria are.

```bash
npm run create-deliverable -- --work-package WP-001 --kind criteria --name "REQ-123 Work packages" --description "Creating and changing work packages."
npm run create-deliverable -- --work-package WP-001 --kind task --name "Docs" --description "Describe the commands." --done-when "The README describes them."
npm run change-deliverable -- --deliverable DEL-002 --done-when "The README and AGENTS.md describe them."
npm run move-deliverable -- --deliverable DEL-002 --work-package WP-002

npm run add-deliverable-criterion -- --deliverable DEL-001 --acceptance-criterion AC-350
npm run move-deliverable-criterion -- --deliverable DEL-003 --acceptance-criterion AC-350
npm run remove-deliverable-criterion -- --deliverable DEL-003 --acceptance-criterion AC-350
```

`add-deliverable-criterion` records the criterion's current revision and text, and why it was deprecated if it was, as its **target**. With `--base main`, it records where the work starts from as the criterion was at the **merge-base** of the current branch and `main`, the version this branch's code is built on, or no criterion if it did not exist then; it reads only the list of event files at the merge-base from Git. Without `--base`, the work starts from the target recorded by the most recently delivered deliverable that held the criterion (`source: delivered`, naming that deliverable and its work package), leaving out deprecated deliverables; when no delivered deliverable held it, the starting point is `unknown`. A criterion can be in only one unfinished deliverable at a time; moving it keeps what was recorded. Deliverable events change only the deliverable's revision: never the work package's, and never the criterion's.

When a planned criterion's text, or whether it is deprecated, changes, the criterion, its deliverable and its work package show `out_of_date: true`. Revisions are not compared, because creating or moving a test scenario, or moving the criterion, changes its revision without changing what it asks for. Bring it up to date with:

```bash
npm run update-deliverable-criterion -- --acceptance-criterion AC-350 --reason "The wording was clarified."
```

This records the criterion as it is now as the target, with the reason, and keeps the starting point. It stops when the text and deprecation still match.

To record how far a deliverable has got:

```bash
npm run set-deliverable-status -- --deliverable DEL-002 --status in-progress
npm run set-deliverable-status -- --deliverable DEL-002 --status done
```

The status is `not-started`, `in-progress` or `done`, and can move in either direction; `--reason` is recorded with it. It writes a `DeliverableStatusChanged` event and stops when the deliverable already has that status. Done records the current commit as evidence, so commit the work first. A criteria deliverable can be done only when local test runs, those recorded in this clone's `test-events/` rather than imported, show every test scenario under its criteria passing: each criterion that is not deprecated needs at least one scenario, and each scenario's latest local result must be a pass, not invalidated since by rewording the scenario or its criterion. A scenario excluded from this machine's platform is left out. Declared platforms and runs imported with `fetch-test-results` never block done; a CI failure shows instead as the test status beside the deliverable. Otherwise it stops and lists each criterion without a scenario and each scenario whose latest local result failed, is missing, was skipped or needs a re-run. The local runs used are recorded with the commit, each with its id, source, platform, commit and whether it had uncommitted changes. A work package's `status` is worked out from its deliverables: `not_started` while all are, or when it has none; `done` when all are; `in_progress` otherwise; `delivered` once recorded.

To retire a deliverable that is no longer wanted:

```bash
npm run deprecate-deliverable -- --deliverable DEL-002 --reason "The docs are written elsewhere."
```

This writes a `DeliverableDeprecated` event. The deliverable stays in its work package and its history, and its entry in the work package's file shows `deprecated: true` and `deprecated_reason`. No command can then change it, move it, give it a status or change its criteria. It is left out of its work package's status and `out_of_date`, and out of delivery, and its criteria can be added to other deliverables.

To record a work package as delivered:

```bash
npm run deliver-work-package -- --work-package WP-001
```

This works on any branch. Every deliverable that is not deprecated must be done, and the test check that done needs must still pass for every criterion in its criteria deliverables; otherwise it stops and lists the deliverables not done, or the scenarios not passing. It writes a `WorkPackageDelivered` event recording the current commit and the local runs used, so commit first, and the work package's file shows `status: delivered` and the `evidence`. A delivered work package and its deliverables are locked: every command that would change them, including their statuses, links from it, and the criteria in its deliverables, refuses and says it is delivered. Other work packages can still depend on it or refer to it, and its criteria can be added to new deliverables: a criterion can be in only one unfinished deliverable, one neither deprecated nor in a delivered work package. `reconcile-events` reports a branch event that changes a work package delivered on the base branch, or delivers one whose deliverables are no longer all done there, as a rule conflict.

`product-model/work-packages/` has one file for each work package, with its size, revision, `depends_on`, `context`, brief, `out_of_date` and deliverables. Each criterion in a deliverable shows `change`: `add` (not at the starting point), `change` (its text differs), `remove` (its target is deprecated), `none` (start and target ask for the same) or `unknown` (no starting point). MCP offers each of these commands as a tool.

### Todos

A todo is a reminder kept outside the product model: something not to forget, but not to work on yet or to see in the branch's product model. Todos have their own event store, the `todo-events/` folder, committed with the branch; the product events never read it, so todos never change the product model, the branch delta or reconciliation.

```bash
npm run add-todo -- --title "Tidy the README" --body "Mention the **todo list**."
npm run change-todo -- --todo TODO-001 --title "Tidy the README and AGENTS.md" --no-body
npm run complete-todo -- --todo TODO-001
npm run reopen-todo -- --todo TODO-001
npm run drop-todo -- --todo TODO-001
npm run recover-todo -- --todo TODO-001
npm run list-todos -- --all
```

- `add-todo` allocates the next `TODO-*` id and writes a `TodoAdded` event; the todo starts open. `--title` is required and must not be blank. `--body`, or `--body-file FILE` for a body of more than one line, is optional Markdown.
- `change-todo` takes `--title`, `--body` or `--body-file`, or `--no-body` to remove the body, records only what differs in a `TodoChanged` event, and refuses when nothing would change. It works whatever the todo's status.
- `complete-todo` moves an open todo to done, `reopen-todo` a done one to open, `drop-todo` an open one to dropped and `recover-todo` a dropped one to open, writing `TodoCompleted`, `TodoReopened`, `TodoDropped` or `TodoRecovered`. Each refuses a todo in any other status and says what status it is in.
- `list-todos` lists the open todos, or with `--all` every todo with its status.
- Every todo command takes `--actor-type`, `--actor-id` and `--occurred-at` as the product commands do, and `--repository-root` to work on another repository's todos.

Each command writes `TODO.md` at the repository root from the todo events: a header saying it is generated, then Open, Done and Dropped sections, each todo as a heading of its id and title followed by its body, with the body's own headings moved down beneath it. `rebuild` writes it too; a repository with no todo events gets none. `check` validates the todo events, including the status rules, and fails when the committed `TODO.md` differs from what they project to. `folders.todoEvents` and `files.todoList` in the configuration file move them. The MCP server and the review UI's Todos tab offer the same changes.

## Setting up another repository, and checking before a push

`product-factory init` adds Product Factory to an existing Git repository without disturbing its files:

```bash
npx product-factory init --name "My product" --description "What it is for."
```

- It stops, changing nothing, outside a Git repository.
- It creates the product events and product model folders, and adds three blocks, each between BEGIN and END comment lines: agent instructions in `AGENTS.md`, line-ending rules in `.gitattributes` and ignore rules in `.gitignore`. The rules name the folders the configuration file sets. Text outside the blocks is never changed, and new blocks take the file's own line endings.
- Each BEGIN line holds the block's template version and a hash of its text. A later `init` replaces an unchanged block with a newer version, leaves a block edited by hand alone with a warning (`--replace-edited-blocks` replaces it), and changes nothing at all if a block's delimiters are missing, duplicated or reversed.
- `--name` and `--description` record the product; `init` refuses them, changing nothing, if product events already exist.
- It writes `.githooks/pre-push`, which runs `product-factory check` before a push to the remote's default branch, against that branch as fetched just then (or against nothing on the first push). It stages the hook as executable, so it runs on Linux and macOS even when committed from Windows.
- It points Git at `.githooks` (`core.hooksPath`) only when Git still uses its own hooks folder and that folder has no active hooks. Otherwise, for example with Husky, it leaves the setting alone, because changing it would switch those hooks off, and prints the line to add to the existing `pre-push`. A `.githooks/pre-push` that is not Product Factory's is never changed.
- It pins the version it ran as. With a `package.json`, it adds the package to `devDependencies` at that exact version and adds a `prepare` script, `git config core.hooksPath .githooks`, so `npm install` turns the hook on in every clone; an existing `prepare` script is left alone, with the text to add. The hook then runs `npx --no -- product-factory check`. Without a `package.json`, it runs `npx --yes @richardthombs/product-factory@<version> check`.
- `--platform linux|windows|macos` (repeatable) records the platforms test results are expected from in `product-factory.config.json`. If the file already lists different platforms, `init` stops and changes nothing.
- `--ci github-actions` writes `.github/workflows/product-factory.yml`, and `--ci azure-pipelines` writes `azure-pipelines.yml`. Each runs the tests on every expected platform (Linux alone if none are listed), keeps each platform's `test-events` folder as a `test-events-<OS>` artifact, and runs the same `product-factory check` command as the hook on pull requests and pushes to the default branch. With a `package.json`, the tests run with `npm test`; without one, the Run tests step fails until you replace it with your test command. The whole file is one Product Factory block, so later versions can update it; a pipeline file that is not Product Factory's is never changed, and `init` explains what to add to it instead.
- With `--ci github-actions`, `init` also adds a `github-actions` test result source named `github`, taking the repository from the `origin` remote. If the remote is missing or not on GitHub, it adds none and prints the settings to add. `--no-test-results-source` leaves the source out. Azure Pipelines gets no source yet, because Product Factory cannot fetch its results; the pipeline keeps them ready for when it can. With Azure Repos, add the pipeline as a build validation branch policy so it runs on pull requests.
- `--interactive` asks about each choice not given as an option: the product's name and description (in a repository without product events), the platforms, the CI system (default none) and, with a CI system, whether to fetch its test results (default yes). An empty answer takes the default. Without `--interactive`, `init` never reads its input.
- Anything it leaves for a person to do is listed under "To do by hand".
- Running `init` again changes nothing. The templates are in `templates/`, and what `init` writes from them is MIT-0.

`product-factory check --base origin/main` validates the events, compares the model they project to with the model committed in `HEAD`, does the same for the todo events and `TODO.md`, and reconciles against the base branch. It changes nothing, names the first check that fails and exits non-zero. With no product events and no todo events yet, it passes.

## Current scope

Implemented event types:

- `ProductCreated`
- `CapabilityAdded`
- `FeatureAdded`
- `RequirementAdded`
- `AcceptanceCriterionAdded`
- `FeatureChanged`
- `RequirementChanged`
- `AcceptanceCriterionChanged`
- `FeatureMovedToCapability`
- `RequirementMovedToFeature`
- `AcceptanceCriterionMovedToRequirement`
- `TestMovedToAcceptanceCriterion`
- `FeatureDeprecated`
- `FeatureStatusChanged`
- `CapabilityStatusChanged`
- `TestCreated`
- `TestChanged`
- `ProductChanged`
- `CapabilityChanged`
- `RequirementDeprecated`
- `AcceptanceCriterionDeprecated`
- `TestDeprecated`

Implemented checks:

- YAML parses successfully
- schema matches event type
- event IDs are unique
- exactly one `ProductCreated` exists
- references resolve in replay order
- entity IDs are unique within their type
- changed features must already exist
- changed requirements must already exist
- changed acceptance criteria must already exist
- moved features must already exist and reference an existing target capability
- deprecated features must already exist
- feature status changes must reference existing features and valid statuses
- capability status changes must reference existing capabilities and valid statuses
- linked acceptance criteria exist before tests are created
- a new test has a scenario description; older tests record both a file path and a test name (test source is not checked)
- changed tests must already exist
- test ids are unique
- concurrency preconditions reference existing entities in replay order
- `expected_last_entity_event_id`, when present, references a prior event that affected that same entity

Implemented projection output:

- `product-model/product.yaml`
- `product-model/project.md`
- `product-model/capabilities/*.yaml`
- `product-model/features/*.yaml`
- `product-model/requirements/*.yaml`
- `product-model/acceptance-criteria/*.yaml`
- `product-model/tests/*.yaml`
- `product-model/indexes/capability-map.yaml`
- `product-model/indexes/traceability-matrix.yaml`
- `product-model/indexes/tests.yaml`
- `product-model/indexes/readiness.yaml`

Additional reporting commands:

- `npm run branch-delta -- --base main` prints a first-class branch-delta report for the current branch and writes gitignored artifacts under `branch-delta/`
- `npm run reconcile-events -- --base main` checks branch-only events against latest accepted entity revisions on the base branch; when reconciliation is not clean it writes gitignored artifacts under `branch-delta/`
- `npm run derive-work-packages -- --base main` derives feature-grouped work-package proposals and writes gitignored artifacts under `branch-delta/`

Local merge-gating hooks included in this repository:

- `.githooks/pre-push` gates pushes targeting `main`
- `.githooks/pre-merge-commit` gates local merge commits created on `main`
