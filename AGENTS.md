# AGENTS.md

<!-- BEGIN product-factory agent-instructions version 2 sha256:c8e10eaf52c71341 -->
## Product Factory

<!-- SPDX-License-Identifier: MIT-0 -->

This repository records how its product is meant to behave with [Product Factory](https://github.com/richardthombs/product-factory).

- `product-events/` holds the product events: the accepted history of every product change, and the only thing that changes the product.
- `product-model/` holds the product model, generated from the events. Read it to understand the product as it is now.

### Rules

1. Never write, edit or delete files in `product-events/` or `product-model/` by hand. Change the product with the commands below; they write one event per change, allocate IDs and rebuild the model.
2. Record a product change before building it, and set the feature to `in_delivery` while it is being built.
3. Before adding a capability or feature, read the model to avoid duplicating one that exists.
4. Reword a requirement, acceptance criterion or test scenario only when it is wrong or unclear. When the meaning changes, add a new acceptance criterion instead, and deprecate what no longer applies.
5. Run `npx product-factory check --base origin/main` before pushing, naming your default branch in place of `main` if it differs.

### Commands

Run `npx product-factory <command> --help` for each command's options. Give a work package brief of more than one line with `--brief-file`: on Windows, `npx` cuts an argument off at its first line break.

- Add: `create-product`, `create-capability`, `create-feature`, `create-requirement`, `create-acceptance-criterion`, `create-test`
- Change: `change-product`, `change-capability`, `change-feature`, `change-requirement`, `change-acceptance-criterion`, `change-test`
- Move: `move-feature`, `move-requirement`, `move-acceptance-criterion`, `move-test`
- Retire: `deprecate-feature`, `deprecate-requirement`, `deprecate-acceptance-criterion`, `deprecate-test`
- Status: `set-feature-status`, `set-capability-status`
- Plan delivery: `create-work-package`, `change-work-package`, `add-work-package-dependency`, `remove-work-package-dependency`, `add-work-package-context`, `remove-work-package-context`, `create-deliverable`, `change-deliverable`, `move-deliverable`, `add-deliverable-criterion`, `remove-deliverable-criterion`, `move-deliverable-criterion`, `update-deliverable-criterion`, `set-deliverable-status`, `deprecate-deliverable`, `deliver-work-package`
- Check: `validate-events`, `rebuild`, `check`, `branch-delta`, `reconcile-events`, `derive-work-packages`
- Tests: `test-results`, `record-test-run`, `fetch-test-results`
- Review: `review` serves a review UI for people

### Delivery

A work package groups deliverables: acceptance criteria to build, tasks and owner actions. Set each deliverable to in progress and then done with `set-deliverable-status`, after committing the work: done for criteria needs every test scenario under them passing in a local test run. Retire a deliverable no longer wanted with `deprecate-deliverable`. When every deliverable is done, `deliver-work-package` records the work package as delivered and locks it.

### Tests

A test scenario has an ID such as `TEST-012` under one acceptance criterion. The test code that implements it puts the ID in square brackets in the test's name, for example `it("exports a plan [TEST-012]", ...)`. With the Product Factory vitest reporter, each run records results in `test-events/`, which is not committed.
<!-- END product-factory agent-instructions -->

## Purpose

This repository implements an event-sourced product model.

Agents working in this repo should treat:

- `/product-events` as the canonical historical and write-side source of truth
- `/product-model` as the canonical current-state and read-side view of the product, generated from events
- `/product-tools` as the supported way to validate, project, and propose changes

For understanding the current state of the product, read `product-model/` first.
For changing the product, use the supported CLI commands.

---

## Core Rules

1. **Never manually edit `product-model/` files to express a product change.**
   - They are generated from events.
   - Read them to understand the current product state.
   - If you need to change the model, add event files or use the supported CLI commands.

2. **Prefer the CLI commands over hand-authoring event files when possible.**
   - The commands allocate IDs correctly.
   - The commands rebuild the generated model.
   - The commands reduce formatting and ordering mistakes.

3. **Validate before considering a change complete.**
   - Run `npm run rebuild` after changes.
   - Run `npm test` if you changed tooling.

4. **Keep changes event-sourced and reviewable.**
   - Propose changes by creating new event files.
   - Do not rewrite accepted history.

5. **Use existing capabilities where appropriate.**
   - Before creating a new capability or feature, inspect the current model for overlap or duplication.

---

## Repository Structure

```text
/product-events   Accepted and proposed product events; canonical history and write-side truth
/product-model    Generated YAML projection; canonical current-state read model
/product-tools    Validation, projection, and proposal tooling
/docs             Design and implementation docs
```

Important files:

- `docs/agentic_product_model_markdown.md`
- `docs/event_sourced_product_model_implementation_plan.md`
- `product-tools/README.md`

---

## Supported Commands

Run commands from the repository root, or from any folder inside it: they find the root by walking up to the nearest folder containing `product-factory.config.json`, `product-events` or `.git`. `product-factory.config.json` can move the product events, product model, test events and branch-delta folders (see `docs/configuration.md`).

### Install

```bash
npm install
```

Run this first in a fresh clone. No command works until dependencies are installed (`tsx` and `vitest` will be missing). It also builds the package into `dist/`.

The npm scripts for `product-factory` sub-commands, such as `npm run rebuild` or `npm run create-feature`, run the command built from this checkout, the same way another repository runs the package; `npx product-factory <command>` does the same. They build the package first, in about 5 seconds, whenever `dist/` is missing or older than the sources, so after changing tooling the next command runs the new code. `npm run review-ui` still runs from the sources with Vite.

`npm install` also enables the local merge-gating hooks by setting `core.hooksPath` to `.githooks` (see `docs/local_git_hooks.md`). Pushes to `main` will then run tests, rebuild, check that `product-model/` is committed and up to date, and reconcile against `origin/main`.

### Validate current event stream

```bash
npm run validate-events
```

### Project generated YAML from events

```bash
npm run project-model
```

### Report branch-only product events relative to a base branch

```bash
npm run branch-delta -- --base main
```

Use this when you need an explicit view of the proposed product delta on the current branch, including branch-only events, changed entities, and inferred change categories.

It writes gitignored artifacts to `branch-delta/branch-delta.yaml` and `branch-delta/branch-delta.md`. Add `--format yaml|json|text` to also print the report.

### Reconcile branch-only events against the base branch

```bash
npm run reconcile-events -- --base main
```

Use this before merging to check that branch events are not stale. It replays branch-only events against the latest accepted state on the base branch and checks each event's concurrency preconditions.

- Clean: exits 0 with no output and no artifacts.
- Conflicts: exits non-zero and writes `branch-delta/reconciliation.yaml` and `branch-delta/reconciliation.md`.

`expected_last_entity_event_id` means the most recent accepted event that affected that specific entity, not the most recent event in the whole stream.

It also reports a branch event that would break a rule once applied on top of the base branch, even when every entity it expected is unchanged: an acceptance criterion added to a deliverable when the base branch has put it in another, or a work package dependency that makes a loop with one added on the base branch. Such a conflict names the rule broken instead of revisions.

### Derive work packages from the branch delta

```bash
npm run derive-work-packages -- --base main
```

Use this to turn the net branch delta into feature-grouped implementation work packages. It writes gitignored artifacts under `branch-delta/`. Add `--format yaml|json|text` to also print the report.

### Validate and regenerate everything

```bash
npm run rebuild
```

This is the default command to run after proposing a change.

### Browse the product model in a web UI

```bash
npm run review-ui   # http://127.0.0.1:5180/  (options: --port, --events-root)
```

Serves a local review UI from a projection of `product-events/` kept in memory and rebuilt whenever the files it was built from change, so it reflects events that have not yet been rebuilt. The page is for people. The same server also serves MCP at `/mcp` (see "Query the product model from an AI agent" in `README.md`); its `get_entity`, `list_entities` and `search` tools are a quick way for an agent to look things up, and its change tools (`create_feature`, `move_test` and so on, one for each command that writes an event) make the same changes as the commands, following the same rules. Otherwise agents should keep reading `product-model/` or call `GET /api/projection` for JSON. The renderer in `product-ui/src/renderer/` may import only React and `product-ui/src/contract/`; a test enforces this.

### Run tests

```bash
npm test
```

Run this if you changed code under `product-tools/`.

---

## Preferred Change Workflows

## 1. Create the initial product

Use only when the event store is empty.

```bash
npm run create-product -- \
  --name "Product Factory" \
  --description "Event-sourced product knowledge system for agent-driven software delivery."
```

What it does:

- allocates the next `PROD-*` id
- allocates the next `EVT-*` id
- writes a `ProductCreated` event
- rebuilds `product-model/`

Do not use this if product events already exist.

---

## 2. Create a capability

```bash
npm run create-capability -- \
  --name "Specify product behaviour" \
  --description "Enables users to define expected product behaviour clearly and testably."
```

What it does:

- allocates the next `CAP-*` id
- allocates the next `EVT-*` id
- writes a `CapabilityAdded` event
- rebuilds `product-model/`

Before using it:

- inspect existing capabilities in `product-model/capabilities/`
- avoid creating duplicate or overlapping capabilities

---

## 3. Create a feature under an existing capability

```bash
npm run create-feature -- \
  --capability CAP-001 \
  --name "Export requirements to Markdown" \
  --description "Exports structured requirements as Markdown."
```

What it does:

- allocates the next `FEAT-*` id
- allocates the next `EVT-*` id
- writes one `FeatureAdded` event
- rebuilds `product-model/`

Requirements:

- `--capability` must reference an existing capability

The feature starts with no requirements. Add them with `create-requirement`, then add each requirement's acceptance criteria with `create-acceptance-criterion`.

---

## 4. Create a requirement under an existing feature

```bash
npm run create-requirement -- \
  --feature FEAT-001 \
  --description "The system shall preserve heading structure when exporting requirements as Markdown."
```

What it does:

- verifies the feature exists
- allocates the next `REQ-*` id
- writes one `RequirementAdded` event
- rebuilds `product-model/`

The requirement starts with no acceptance criteria. Add them with `create-acceptance-criterion`, one command per criterion.

---

## 5. Add an acceptance criterion to an existing requirement

```bash
npm run create-acceptance-criterion -- \
  --requirement REQ-001 \
  --text "Given a requirement with lists, when it is exported to Markdown, then the list structure is preserved."
```

What it does:

- verifies the requirement exists, and that it does not already have a criterion with the same text
- allocates the next `AC-*` id and `EVT-*` id
- writes one `AcceptanceCriterionAdded` event, recording the requirement's current revision so `reconcile-events` reports it as stale if the requirement changes on the base branch first
- rebuilds `product-model/`

Use this when an existing requirement needs another acceptance criterion, for example when a behaviour is added. Prefer a new criterion to rewording an existing one when the meaning changes.

---

## 6. Change the name or description of the product, a capability or a feature

```bash
npm run change-product -- --name "Product Factory" --description "Event-sourced product knowledge system."
npm run change-capability -- --capability CAP-001 --name "Specify product behaviour"
npm run change-feature -- \
  --feature FEAT-001 \
  --name "Export requirements" \
  --description "Exports structured requirements as Markdown with preserved headings."
```

What they do:

- verify the product, capability or feature exists
- take `--name`, `--description` or both, and record only the values that differ from the current ones
- stop, explaining that nothing would change, when neither is given or both match the current values
- allocate the next `EVT-*` id
- write a `ProductChanged`, `CapabilityChanged` or `FeatureChanged` event
- rebuild `product-model/`

Use these when a name or description is wrong or unclear. The ID and history stay the same. A model file's name ends with the entity's name, so renaming a capability or feature also renames its generated file.

---

## 7. Change an existing requirement

```bash
npm run change-requirement -- \
  --requirement REQ-001 \
  --description "The system shall preserve heading structure when exporting generated requirements as Markdown."
```

What it does:

- verifies the requirement exists
- allocates the next `EVT-*` id
- writes a `RequirementChanged` event
- rebuilds `product-model/`

Use this when an existing requirement needs to be refined without inventing a replacement requirement id.

---

## 8. Change an existing acceptance criterion

```bash
npm run change-acceptance-criterion -- \
  --acceptance-criterion AC-001 \
  --text "Given exported Markdown with headings, when it is opened in a Markdown viewer, then the heading structure is preserved."
```

What it does:

- verifies the acceptance criterion exists
- allocates the next `EVT-*` id
- writes an `AcceptanceCriterionChanged` event
- rebuilds `product-model/`

Use this when an existing acceptance criterion needs to be refined without inventing a replacement acceptance criterion id.

---

## 9. Move an existing feature to another capability

```bash
npm run move-feature -- \
  --feature FEAT-001 \
  --capability CAP-002
```

What it does:

- verifies the feature exists
- verifies the target capability exists
- allocates the next `EVT-*` id
- writes a `FeatureMovedToCapability` event
- rebuilds `product-model/`

Use this when product-model clarification shows a feature belongs under a different capability.

---

## 10. Move an existing requirement, acceptance criterion or test scenario

```bash
npm run move-requirement -- \
  --requirement REQ-001 \
  --feature FEAT-002
```

What it does:

- verifies the requirement exists, the target feature exists, and the requirement is not already in it
- allocates the next `EVT-*` id
- writes a `RequirementMovedToFeature` event; the requirement keeps its id, acceptance criteria and test scenarios
- rebuilds `product-model/`

Use this when a requirement belongs to a different feature, for example when splitting a feature in two. Reword the requirement afterwards with `change-requirement` if its wording assumed the old feature.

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

---

## 11. Deprecate a feature, requirement, acceptance criterion or test scenario

```bash
npm run deprecate-feature -- \
  --feature FEAT-001 \
  --reason "Replaced by a new workflow."
```

What it does:

- verifies the feature exists
- allocates the next `EVT-*` id
- writes a `FeatureDeprecated` event
- rebuilds `product-model/`

Use this when a feature should remain in history but no longer be treated as current product direction.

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

---

## 12. Change feature readiness status

```bash
npm run set-feature-status -- \
  --feature FEAT-001 \
  --status implementation_ready \
  --reason "Specification is complete and ready for delivery."
```

What it does:

- verifies the feature exists
- allocates the next `EVT-*` id
- writes a `FeatureStatusChanged` event
- rebuilds `product-model/`

Use this when a feature moves between definition, delivery, verification, or deprecation states.

---

## 13. Change capability readiness status

```bash
npm run set-capability-status -- \
  --capability CAP-001 \
  --status scoped \
  --reason "Capability boundaries and first feature slices are defined."
```

What it does:

- verifies the capability exists
- allocates the next `EVT-*` id
- writes a `CapabilityStatusChanged` event
- rebuilds `product-model/`

Use this when a capability moves between shaping, scoping, delivery, or deprecation states.

---

## 14. Create a test scenario for an acceptance criterion

```bash
npm run create-test -- \
  --acceptance-criterion AC-008 \
  --description "Record a test scenario for an acceptance criterion; one TestCreated event is written and no source file changes."
```

What it does:

- verifies the acceptance criterion exists
- allocates the next `TEST-*` id and `EVT-*` id
- writes one `TestCreated` event recording `test_id`, `acceptance_criterion_id` and `description`
- never reads or changes source code
- rebuilds `product-model/`

Then mark the test code that implements the scenario with its TEST id (see "Test scenarios and results" below). To reword a scenario later without changing its TEST id:

```bash
npm run change-test -- --test TEST-071 --description "A clearer description of the scenario."
```

This writes a `TestChanged` event. Rewording a scenario, or its acceptance criterion with `change-acceptance-criterion`, also writes a `results_invalidated` test result event to `test-events/`: the scenarios' earlier results show as Needs re-run and count as not passed until the tests run again. A test may implement one scenario per acceptance criterion it checks; one acceptance criterion may have several scenarios.

If a scenario cannot apply to a platform, for example because it tests something only Linux and macOS have, exclude that platform with `--exclude-platform windows` on `create-test`, or on `change-test` for an existing scenario (`--no-excluded-platforms` removes exclusions). Do not leave such a test simply skipped: a skip counts as not passed, while an excluded platform is not counted at all. Keep the test code's own skip in line with the exclusion.

---

## 15. Record work packages

A work package is a brief for one piece of delivery work. It sits outside the product tree, and its events never change a product entity.

```bash
npm run create-work-package -- --name "Work packages and links" --brief "What to build, for whoever builds it." --size medium
npm run change-work-package -- --work-package WP-001 --brief "A clearer brief."
npm run add-work-package-dependency -- --work-package WP-002 --depends-on WP-001
npm run add-work-package-context -- --work-package WP-002 --context WP-001
```

`remove-work-package-dependency` and `remove-work-package-context` undo a link. Sizes are `small`, `medium` and `large`. The commands refuse links to itself and dependency loops.

A brief is Markdown and usually has more than one line. Write it to a file and pass `--brief-file brief.md` instead of `--brief`, or use the MCP `create_work_package` and `change_work_package` tools: on Windows, `npx` and `npm run` go through a batch file that cuts an argument off at its first line break.

A work package holds deliverables: `criteria` (acceptance criteria to implement), `task` or `owner-action` (both need `--done-when`).

```bash
npm run create-deliverable -- --work-package WP-001 --kind criteria --name "REQ-123 Work packages" --description "Creating and changing work packages."
npm run add-deliverable-criterion -- --deliverable DEL-001 --acceptance-criterion AC-350 --base main
```

`--base` records where the work starts from: the criterion at the merge-base with that branch. Without it, the work starts from what the most recently delivered deliverable holding the criterion recorded as its target, or is unknown when none did. `change-deliverable`, `move-deliverable`, `move-deliverable-criterion` and `remove-deliverable-criterion` adjust them. A criterion can be in only one deliverable. When a planned criterion's text or deprecation changes, it shows `out_of_date: true`; `update-deliverable-criterion --acceptance-criterion AC-350 --reason "..."` brings it up to date. Each work package has a file in `product-model/work-packages/`, listing its deliverables. See `docs/feat046_implementation_plan.md` for what is still to come.

`set-deliverable-status --deliverable DEL-002 --status not-started|in-progress|done [--reason "..."]` records how far a deliverable has got, in either direction; done records the current commit, so commit the work first. A criteria deliverable can be done only when local test runs show every test scenario under its criteria passing: each scenario's latest local result must be a pass, not invalidated since by rewording the scenario or its criterion. Declared platforms and runs imported from CI do not block it; the local runs used are recorded as evidence. A work package's status is worked out from its deliverables: not started, in progress, or done when all are.

`deliver-work-package --work-package WP-001` records a work package as delivered, on any branch, once every deliverable is done and the same local test check still passes; it records the commit and the runs used, so commit first. Delivered locks the work package and its deliverables: every command that would change them refuses, though other work packages can still depend on it or refer to it, and its criteria can be planned again in new deliverables. A criterion can be in only one unfinished deliverable: one neither deprecated nor in a delivered work package.

`deprecate-deliverable --deliverable DEL-002 --reason "..."` retires a deliverable that is no longer wanted. It stays in its work package, the model and its history, but no command can change it, give it a status or change its criteria; it no longer counts towards its work package's status, out-of-date state or delivery; and its criteria can be added to other deliverables.

---

## 16. Keep a todo list

Todos are reminders that are not part of the product model: things the user doesn't want to forget but doesn't want to work on yet, or to see in the branch's product model. They live in their own event store, `todo-events/`, and are projected into `TODO.md`. Never edit either by hand.

```bash
npm run add-todo -- --title "Tidy the README" --body-file body.md
npm run change-todo -- --todo TODO-001 --title "Tidy the README and AGENTS.md"
npm run complete-todo -- --todo TODO-001    # open -> done
npm run reopen-todo -- --todo TODO-001      # done -> open
npm run drop-todo -- --todo TODO-002        # open -> dropped
npm run recover-todo -- --todo TODO-002     # dropped -> open
npm run list-todos -- --all
```

Each writes one todo event and regenerates `TODO.md`; `rebuild` regenerates it too and `check` checks it. `change-todo` takes `--no-body` to remove the body. The MCP server offers the same as `list_todos`, `add_todo`, `change_todo`, `complete_todo`, `reopen_todo`, `drop_todo` and `recover_todo`, and the review UI's Todos tab can make the same changes. Todo events never appear in the branch delta, reconciliation or work packages.

---

## Agent Workflow Expectations

When asked to create or change product structure, follow this sequence.

### Step 1: Inspect current state

Read the generated model first:

- `product-model/project.md`
- `product-model/product.yaml`
- `product-model/indexes/capability-map.yaml`
- `product-model/indexes/traceability-matrix.yaml`
- relevant files under:
  - `product-model/capabilities/`
  - `product-model/features/`
  - `product-model/requirements/`

Goal:

- understand existing structure
- avoid duplicates
- choose the correct parent capability

### Step 2: Prefer a supported command

Use:

- `create-product`
- `create-capability`
- `create-feature`
- `create-requirement`
- `create-acceptance-criterion`
- `change-product`
- `change-capability`
- `change-feature`
- `change-requirement`
- `change-acceptance-criterion`
- `move-feature`
- `move-requirement`
- `move-acceptance-criterion`
- `move-test`
- `deprecate-feature`
- `deprecate-requirement`
- `deprecate-acceptance-criterion`
- `deprecate-test`
- `set-feature-status`
- `set-capability-status`
- `create-test`
- `change-test`
- `create-work-package`, `change-work-package`
- `add-work-package-dependency`, `remove-work-package-dependency`
- `add-work-package-context`, `remove-work-package-context`
- `create-deliverable`, `change-deliverable`, `move-deliverable`
- `add-deliverable-criterion`, `remove-deliverable-criterion`, `move-deliverable-criterion`, `update-deliverable-criterion`
- `set-deliverable-status`
- `deprecate-deliverable`
- `deliver-work-package`

Always use these. Never write, edit or delete event files by hand.

### Step 3: Rebuild

After any change:

```bash
npm run rebuild
```

### Step 4: Verify result

Inspect:

- `product-model/product.yaml`
- changed generated entity files
- `product-model/indexes/traceability-matrix.yaml`

Make sure the projected model matches the intended change.

### Step 5: If tooling changed, run tests

```bash
npm test
```

---

## Never Write Events by Hand

Every product event is written by a command. Never create, edit or delete files in `product-events/` by hand, for any reason, including when no command can make the change you need.

If no command can make the change:

1. stop, and tell the product owner which change is needed and which command is missing
2. propose specifying the missing command, or the extension to an existing one, through the normal workflow
3. once it is approved and built, make the change with the command

Tests that need event files write them into temporary event stores, never into this repository's `product-events/`.

Do **not** manually edit generated YAML to reflect the change.

---

## What an Agent Should Not Do

Do not:

- edit `/product-model` directly to express a product change
- write, edit or delete files in `/product-events` by hand
- invent IDs when a command can allocate them
- create a new capability without checking for an existing suitable one
- leave the repo in a state where `npm run rebuild` fails
- change tooling without running tests
- treat a proposed branch change as accepted product state

---

## Current Event Types in Scope

The current vertical slice supports:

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
- `WorkPackageAdded`
- `WorkPackageChanged`
- `WorkPackageDependencyAdded`
- `WorkPackageDependencyRemoved`
- `WorkPackageContextAdded`
- `WorkPackageContextRemoved`
- `DeliverableAdded`
- `DeliverableChanged`
- `DeliverableMovedToWorkPackage`
- `DeliverableCriterionAdded`
- `DeliverableCriterionRemoved`
- `DeliverableCriterionMoved`
- `DeliverableCriterionUpdated`
- `DeliverableStatusChanged`
- `WorkPackageDelivered`
- `DeliverableDeprecated`

The current model depth is:

```text
Product -> Capability -> Feature -> Requirement -> Acceptance Criterion -> Test
```

## Test scenarios and results

A test in the product model is a **scenario**: a TEST id under one acceptance criterion, with a description of what it checks. The product model never points at source code.

The test code points at the scenario instead. A vitest test implements a scenario when its own name contains the TEST id in square brackets:

```ts
it("replays events in timestamp order regardless of their ids and file names [TEST-067]", async () => {
  // ...
});
```

- A test that implements two scenarios names both: `[TEST-021] [TEST-024]`.
- The test does not mention acceptance criteria; the model records which acceptance criterion each scenario belongs to.
- When tests run, `ProductTestReporter` (configured in `vitest.config.ts`) writes a result event for each marked test to `test-events/<run_id>.jsonl`. This folder is git-ignored and is never part of product history. The format is the JSON Schema in `product-tools/schemas/test-result-event.v1.schema.json`.
- Renaming a test is safe as long as the marker stays in its name.
- \	est-events/\ is disposable. Deleting it, or old run files in it, only forgets those results; the next test run recreates it.

Older tests created before scenarios had descriptions also record `file_path` and `test_name`. Those fields are kept for history but are no longer checked.

Do not assume deployment, release, or incident events exist unless you add them explicitly. Name and description changes to the product, capabilities and features, feature moves, feature deprecation, and capability/feature status changes are in scope.

Any event may also carry optional concurrency metadata, which `reconcile-events` uses to detect stale branch proposals:

```yaml
metadata:
  concurrency:
    preconditions:
      - entity_type: acceptance_criterion
        entity_id: AC-027
        expected_revision: 2
        expected_last_entity_event_id: EVT-20260601-0030  # optional
```

Feature statuses: `active`, `proposed`, `defining`, `implementation_ready`, `in_delivery`, `implemented`, `evolving`, `deprecated`. Recorded statuses stop at `implemented`; `verified` cannot be recorded. Instead, every node has a test status (Failed, Incomplete, Partial coverage, No tests, Never run or Passed; No tests means exactly zero tests beneath it, Partial coverage means some tests but at least one acceptance criterion without any), worked out from the tests beneath it and shown after its recorded status, so a fully tested feature shows `Implemented` `Passed`. Recorded and test statuses are never combined into one badge. Deprecated capabilities, features, requirements, acceptance criteria and test scenarios, and everything beneath them, are left out of the test status of the nodes above them.

Capability statuses: `active`, `proposed`, `shaping`, `scoped`, `partially_delivered`, `delivered`, `evolving`, `deprecated`.

---

## Quick Decision Guide

### If asked to create the first product in an empty repo
Use `create-product`.

### If asked to add a new stable area of value
Inspect existing capabilities, then use `create-capability` if needed.

### If asked to add a new user-facing or implementation slice under a capability
Use `create-feature`.

### If asked to add more requirements to an existing feature
Use `create-requirement`.

### If asked to add an acceptance criterion to an existing requirement
Use `create-acceptance-criterion`.

### If asked to rename or redescribe the product, a capability or a feature
Use `change-product`, `change-capability` or `change-feature`.

### If asked to refine an existing requirement
Use `change-requirement`.

### If asked to refine an existing acceptance criterion
Use `change-acceptance-criterion`.

### If asked to move a feature under a different capability
Use `move-feature`.

### If asked to move a requirement to a different feature
Use `move-requirement`.

### If asked to move an acceptance criterion to a different requirement
Use `move-acceptance-criterion`.

### If asked to move a test scenario to a different acceptance criterion
Use `move-test`.

### If asked to deprecate an existing feature
Use `deprecate-feature`.

### If asked to retire a requirement, acceptance criterion or test scenario
Use `deprecate-requirement`, `deprecate-acceptance-criterion` or `deprecate-test`.

### If asked to update feature readiness or delivery state
Use `set-feature-status`.

### If asked to update capability maturity or delivery state
Use `set-capability-status`.

### If asked to create test coverage for an acceptance criterion
Use `create-test` to record the scenario, then put its `[TEST-nnn]` marker in the name of the test that implements it.

### If asked to reword a test scenario
Use `change-test`.

### If asked to inspect what product changes a branch proposes
Use `branch-delta` relative to the appropriate base branch.

### If asked to plan implementation work for a branch
Use `derive-work-packages` relative to the appropriate base branch.

### If asked whether a branch is safe to merge
Use `reconcile-events` relative to the latest base branch (for example `origin/main` after a fetch).

### If asked to update generated YAML directly
Do not do that. Add or modify events instead.

### If asked to make a change and no command exists yet
Do not write the event by hand. Tell the product owner which command is missing, and propose specifying and building it.

---

## Minimum Definition of Done for Agent Changes

A product-model change is not done until:

1. the event files exist
2. `npm run rebuild` passes
3. generated output reflects the intended change
4. `npm test` passes if tooling was modified
5. `npm run reconcile-events -- --base main` is clean before merging to `main`
6. after merging to `main`, the CI run for the merged commit on `main` has finished and its results are imported (see below)
7. the agent can explain what changed and why

## After Merging to main

Pushing to `main` starts a new CI run for the merged commit. A merge is not finished until that run has been checked and its results imported:

1. Wait for the CI run on `main` for the merged commit to finish, and check that every job succeeded.
2. Run `npm run fetch-test-results` on `main`, at that commit, to import the run's results.
3. Run `npm run test-results` and confirm the results come from `main`.

Results fetched from a pull request's CI run are labelled with the pull request's branch, not `main`, because that run tests the branch merged into `main` before the merge. They are useful for deciding whether to merge, but they do not replace the run on `main`. Do not report a merge as done until the `main` run's results have been imported.

---

## Windows Notes

- **Line endings.** `.gitattributes` forces LF line endings for `product-model/**`, matching what `npm run rebuild` writes, so a rebuild should not mark generated files as modified. If every generated file shows as modified after a rebuild, the clone predates that rule: delete `product-model/` and run `git checkout -- product-model` once. Do not commit line-ending-only changes.
- **Test timeouts.** Tests that create temporary Git repositories (`branchDelta`, `reconciliation`, `deriveWorkPackages`) are slow on Windows. `vitest.config.ts` raises the test and hook timeouts to 60 seconds for this reason; do not lower them without checking on Windows.
