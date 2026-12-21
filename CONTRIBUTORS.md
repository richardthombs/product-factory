# Contributing to Product Factory

This guide explains how the code is organised, how to build and test it, and how to make common kinds of change. For what the project is and how to use it, see [`README.md`](README.md). AI agents should also follow [`AGENTS.md`](AGENTS.md).

## Two kinds of contribution

There are two quite different ways to change this repository. Keep them clear in your head:

1. **Changing the product definition** — adding or refining capabilities, features, requirements, acceptance criteria or tests. You do this by adding **event files** using the `npm run create-*`, `change-*` and similar commands. You never edit `product-model/` directly.
2. **Changing the tooling** — the TypeScript code under `product-tools/`. This is normal code work, with tests.

Because the repository describes itself, a tooling change usually needs both. If you add a new command, record it as a feature with requirements and acceptance criteria, record a test scenario for each acceptance criterion with `npm run create-test`, and put the scenario's `[TEST-nnn]` marker in the name of the test that implements it.

## Development setup

You need Node.js 24 or later, npm and Git.

```bash
npm install   # also enables the Git hooks in .githooks/ for this clone
```

This repository manages its own product model with the `product-factory` command built from the same commit, the same way other repositories use the package. The npm scripts for its sub-commands run `product-tools/scripts/run-built.mjs`, which builds the package first whenever `dist/` is missing or older than anything the build reads, then runs `bin/product-factory.js`. The tests and `npm run review-ui` run the TypeScript sources directly through [`tsx`](https://github.com/privatenumber/tsx) and Vite, and `tsconfig.json` is set to `noEmit`. CI's `validate-and-project` job builds the package and runs the built `product-factory check`.

`AGENTS.md`, `.gitattributes` and `.gitignore` each start with the block `init` writes into every repository; this repository's own instructions, rules and entries are outside it. Running `npm run init` here reports nothing to do while they match; a test checks they do. Change the shared text in `templates/`, then run `npm run init` to update the blocks.

The package that other repositories install is compiled. `npm run build` compiles the sources to JavaScript in the git-ignored `dist/` folder, using `tsconfig.build.json`, copies the JSON Schemas beside them, and builds the review UI into `dist/review-ui/` with Vite. The compiled review server serves those files itself, so the package does not need Vite; run from the sources, as `npm run review-ui` does, it uses Vite instead. The build fails if the review UI bundles code from a package that `THIRD_PARTY_NOTICES.md` does not credit, because the package then ships that code. TypeScript drops a file's first comment when it removes the type-only import beneath it, so the build puts each source file's SPDX licence line back at the top of its compiled file. `npm pack` builds first, and the tests pack and install the package once per run to check it as another repository would use it. The single `product-factory` command starts at `bin/product-factory.js`, which checks the Node.js version against `engines` in `package.json` before loading `dist/product-tools/src/cli/product-factory.js`.

| Task | Command |
| --- | --- |
| Run the tests | `npm test` |
| Run one test file | `npx vitest run product-tools/tests/createFeature.test.ts` |
| Watch mode | `npx vitest` |
| Type-check | `npx tsc -p tsconfig.json` |
| Validate events and regenerate the model | `npm run rebuild` |
| Build the package into `dist/` | `npm run build` |
| Try the built command | `node bin/product-factory.js --help` |

Main dependencies: [`zod`](https://zod.dev) for event schemas, [`yaml`](https://eemeli.org/yaml/) for reading and writing YAML, and [`vitest`](https://vitest.dev) for tests. The review UI uses [React](https://react.dev) 19 and [Vite](https://vite.dev) 7, with [jsdom](https://github.com/jsdom/jsdom) and [Testing Library](https://testing-library.com) for component tests. Vite is pinned to 7 to match Vitest 3, which is also why `@vitejs/plugin-react` is pinned to 5.

To work on the review UI, run `npm run review-ui`. Vite reloads the browser automatically when you edit files under `product-ui/src/`.

One test (TEST-180) opens the packaged review UI in a real browser through [`playwright-core`](https://playwright.dev), using the Chrome or Edge already installed on the machine; it downloads no browser. GitHub's runners have Chrome. Locally, install Chrome or Edge if you have neither.

## How it works

Everything follows one pipeline:

```text
product-events/**/*.yaml
        │  load and parse                    validation/validateEvents.ts
        ▼
  schema check (zod)                         schemas/events.ts
        │
        ▼
  sort by occurred_at (UTC instant), then id (numeric sequence)
        │
        ▼
  repository rules                           validation/validateEvents.ts
  (unique ids, references exist, tests resolve in source, concurrency preconditions)
        │
        ▼
  replay into in-memory state                projection/replay.ts
  (also tracks each entity's revision and last affecting event)
        │
        ▼
  write product-model/                       projection/projectModel.ts, projectDocument.ts
```

The commands that create events (`commands/*.ts`) all follow the same pattern:

1. Validate the existing event stream and refuse to continue if it is invalid.
2. Check that the referenced entities exist.
3. Allocate new IDs from the existing events (`util/ids.ts`).
4. Write one YAML file per event under `product-events/YYYY/MM/DD/`, using the `wx` flag so an existing file is never overwritten.
5. Regenerate `product-model/`.
6. If anything fails, delete the files just written and regenerate again, so the repository is left as it was.

The Git-aware tools build on the same pipeline:

- **Branch delta** (`delta/`) loads the base branch's events with `git ls-tree` and `git show`, works out which events exist only on the current branch, replays both streams, and compares the resulting states. Changes are reported by their *net* effect, so an entity added and then refined on the same branch is reported once, as added.
- **Work packages** (`work-packages/`) group the net branch delta by feature into implementation slices.
- **Reconciliation** (`reconciliation/`) replays branch-only events on top of the base branch's latest state and checks each event's concurrency preconditions. Any mismatch is a conflict, and the command exits with a non-zero code.

## Code layout

```text
product-tools/
  src/
    cli/              Thin entry points: parse --flags, call a command, print results. One per npm script.
    commands/         Command implementations: validate → allocate ids → write events → rebuild.
      concurrency.ts  Helpers for building concurrency preconditions.
    schemas/
      events.ts       Zod schemas for the event envelope and every payload type. Start here.
    domain/
      status.ts       Allowed feature and capability statuses.
    validation/       Loads event files, orders them and enforces repository rules.
    projection/       Replays events into state and writes product-model/.
    delta/            Branch-delta calculation, Git access and report rendering.
    work-packages/    Derives work packages from a branch delta.
    reconciliation/   Checks branch events against the latest base-branch state.
    util/             IDs, slugs, file listing, and helpers that add the "generated" header to YAML and Markdown.
  scripts/            Repository maintenance scripts (install-git-hooks.mjs, run by npm's prepare step; build.mjs; run-built.mjs, which the npm scripts use to run the built command).
  tests/              Vitest tests, one file per command or area.
  README.md           Detailed command reference.
  IMPLEMENTATION_CHECKLIST.md

product-ui/                  The review UI (npm run review-ui).
  index.html                 Browser page; loads src/client/main.tsx.
  vite.config.ts             Vite configuration used by the review server.
  src/
    contract/
      projectionViewModel.ts The data contract between server and renderer: a plain, JSON-serialisable,
                             versioned view of the projected model. No dependencies.
    renderer/                Reusable React components (.tsx). May import only React, the contract and
                             each other; a test enforces this so the renderer can move into a larger framework.
    client/                  Browser entry point: fetches /api/projection and renders it, plus styles.
    server/                  Node server: validates and replays product-events/ in memory on every request
                             (never reads product-model/), serves GET /api/projection, and runs Vite in
                             middleware mode so the API and UI share one port.
  tests/                     Renderer tests (jsdom), server tests and view-model tests, with a hand-written fixture.
```

## The event format

Every event file has the same envelope:

```yaml
id: EVT-20260601-0037              # EVT-<yyyymmdd>-<sequence>, unique
type: AcceptanceCriterionChanged   # one of the types in schemas/events.ts
occurred_at: 2026-06-01T09:26:00.000Z
actor:
  type: agent                      # agent | human | system
  id: requirement_analyst
source:                            # optional
  change_proposal_id: CHG-002
  conversation_id: ...
metadata:                          # optional
  concurrency:
    preconditions:
      - entity_type: acceptance_criterion
        entity_id: AC-027
        expected_revision: 2
        expected_last_entity_event_id: EVT-20260601-0030   # optional
payload:
  acceptance_criterion_id: AC-027
  text: Given ...
```

Things to know:

- **Order** comes from `occurred_at` as a point in time, then from the event ID, with its sequence number compared as a number (so `…-9999` comes before `…-10000`). File names and folders don't matter. This rule lives in `compareLoadedEvents` and is used everywhere events are validated, projected, compared or reconciled. The one deliberate difference is `reconcile-events`, which replays all base-branch events first and then applies branch-only events on top.
- **Timestamps are UTC.** `occurred_at` must end in `Z`, for example `2026-06-01T09:00:00.000Z`. Offsets and zone-less times are rejected, in event files and in `--occurred-at`.
- **One timestamp per command.** Every event written by one command shares a single timestamp, chosen by `allocateOccurredAt` in `product-tools/src/util/eventTime.ts`: the current time, but never earlier than the latest event already in the store. Their sequential IDs give their order. Use this helper in any new command rather than `new Date()`.
- **Entity IDs** (`CAP-001`, `FEAT-014` and so on) are allocated as one more than the highest existing number, zero-padded to three digits. **Event IDs** are numbered per day, padded to four digits.
- **Revisions** are not stored. Replay works them out: an entity's revision goes up by one for each event that affects it.
- **History is append-only.** Once an event is on `main`, don't edit or delete it. Add a new event instead.

## Tests

Tests live in `product-tools/tests/` and `product-ui/tests/`, and follow a few conventions:

- **Isolated temporary folders.** Each test creates its own `product-events/` and `product-model/` folders under the system temp directory with `mkdtemp`, and removes them in `afterEach`. Tests never read or write this repository's own `product-events/` or `product-model/`, so recording product changes can never break a test. When a test needs a realistic store, `createSampleEventStore()` in `product-tools/tests/helpers/sampleEventStore.ts` builds one with every event type, fixed timestamps and predictable ids and revisions. The real event store is checked by `npm run rebuild` and the "model is up to date" check in CI and the pre-push hook.
- **Fixed timestamps.** Pass `occurredAt` explicitly so generated IDs and output are predictable.
- **Real Git where needed.** The branch-delta, reconciliation and work-package tests create throwaway Git repositories and run the CLI through `tsx` as a child process. They are slow, especially on Windows, which is why `vitest.config.ts` sets 60-second test and hook timeouts.
- **TEST markers.** A test that implements a product test scenario has the scenario's TEST id in square brackets in its name, such as `it("reports inferred change categories [TEST-022]", …)`. Record the scenario first with `npm run create-test`; it prints the TEST id to use. A test implementing two scenarios names both. The test never mentions acceptance criteria.
- **Test results.** `vitest.config.ts` adds `ProductTestReporter`, which writes a result event for every marked test to `test-events/<run_id>.jsonl` at the repository root. The folder is git-ignored. The format is defined by `product-tools/schemas/test-result-event.v1.schema.json`; set `PRODUCT_TEST_EVENTS_DIR` to write somewhere else. The folder is disposable: delete it, or any run files in it, whenever you like. Tests whose results were deleted show as never run until the tests run again.
- **UI tests.** React component tests are `.test.tsx` files that start with `// @vitest-environment jsdom` and use Testing Library. They render from the fixture in `product-ui/tests/fixtures/`, not from the server, which proves the renderer needs nothing but the data contract.

> **Keep the marker when renaming a test.** Validation no longer reads test source, so renaming or moving a test never breaks the build. But if the `[TEST-nnn]` marker is lost, that scenario stops receiving results. Use `npm run change-test` to reword a scenario; its TEST id stays the same.

## Common changes

### Adding a new command for an existing event type

1. Add the implementation in `product-tools/src/commands/`, copying the closest existing command.
2. Add a thin entry point in `product-tools/src/cli/` that exports `command`, made with `defineCommand` from `cli/args.ts`. List every option it accepts, so `--help` describes it and unknown options are refused, and end it with `runIfMain(import.meta.url, command)`.
3. Add it to `SUB_COMMANDS` in `cli/product-factory.ts`, and add the npm script to `package.json`.
4. Add tests in `product-tools/tests/`.
5. Document it in `product-tools/README.md`, `AGENTS.md` and, if it's user-facing, `README.md`.

### Adding a new event type

The event type has to be handled at every stage of the pipeline. Using `FeatureChanged` as a model, update:

1. `schemas/events.ts` — the payload schema, the `type` enum in the envelope, and the discriminated union.
2. `validation/validateEvents.ts` — reference checks, the entity it affects (for concurrency checks), and `summarizeEvents`.
3. `projection/replay.ts` — how the event changes state, and which entity revision it increases.
4. `projection/` writers, if the event introduces new fields to show.
5. `delta/branchDelta.ts` — how the event contributes to net change and change categories.
6. A command, entry point and npm script, as above.
7. Tests for validation, replay or projection, and the command. Add the command to `FIXTURE_COMMANDS` in `product-tools/scripts/write-compatibility-fixture.mjs`, so each release's compatibility fixture uses the new type; a test fails until it does.
8. Documentation: `AGENTS.md` ("Current Event Types in Scope"), `product-tools/README.md`, and `product-tools/IMPLEMENTATION_CHECKLIST.md` if relevant.

A quick way to find every place an existing type is handled:

```bash
git grep -n '"FeatureChanged"' -- product-tools/src
```

### Licence lines

Every source file starts with an SPDX licence line. The vitest reporter, and every module it imports directly or indirectly, are `LGPL-3.0-or-later`, so that a repository under any licence can use the reporter. Every other file is `GPL-3.0-or-later`. Files `init` writes, their templates in `templates/`, and the JSON Schemas are `MIT-0`. The full texts are in `LICENSE`, `COPYING.LESSER` and `LICENSE-MIT-0`.

After adding a source file, or making the reporter import another module, run `node product-tools/scripts/licences.mjs` to write or correct every licence line. A test fails while any line is missing or wrong.

### Changing what the generated model looks like

Edit the writers in `projection/`. Then run `npm run rebuild` and commit the regenerated `product-model/` with your code change. CI fails if the committed model doesn't match what the tools generate.

## Before you open a pull request

Run:

```bash
npm test
npx tsc -p tsconfig.json
npm run rebuild
git fetch origin
npm run reconcile-events -- --base origin/main
```

Then check that:

- [ ] New product behaviour is recorded as events, and the regenerated `product-model/` is committed.
- [ ] Acceptance criteria have test scenarios recorded with `npm run create-test`, and the tests that implement them carry their `[TEST-nnn]` markers.
- [ ] Documentation is updated (`README.md`, `AGENTS.md`, `product-tools/README.md`) if commands or behaviour changed.
- [ ] No existing event files on `main` have been edited or deleted.

## Continuous integration

[`.github/workflows/product-model.yml`](.github/workflows/product-model.yml) runs on every pull request and every push to `main`:

1. **`test`**, on Linux, Windows and macOS: `npm ci`, then `npm test`, keeping each platform's `test-events/` as an artifact for `npm run fetch-test-results`.
2. **`validate-and-project`**, on Linux: builds the package and runs the built `product-factory check` against the pull request's target branch, or against `main` as it was before the push. `check` validates the events, fails if the committed `product-model/` differs from a rebuild, and reconciles. If it fails, the `branch-delta/` reports are uploaded as a build artifact so you can see the conflict.

[`.github/workflows/release.yml`](.github/workflows/release.yml) publishes the package when a version tag is pushed; see [RELEASING.md](RELEASING.md).

The local hooks in `.githooks/` (enabled by `npm install`) run similar checks before you push to, or merge into, `main`, including a check that the committed `product-model/` is up to date. They can be bypassed, so CI is the gate that counts. Hook files must stay executable and keep LF line endings; `.gitattributes` enforces the line endings.

## Line endings on Windows

The tools write files with Unix line endings (LF). With `core.autocrlf=true`, Git would normally check files out with Windows line endings (CRLF), so every rebuild would make all the generated files look modified. To prevent this, `.gitattributes` forces LF for `product-model/**` (and for `.githooks/*`, which must use LF to run under `sh`).

If you cloned before that rule was added, refresh the generated files once:

```bash
rm -rf product-model                 # PowerShell: Remove-Item -Recurse -Force product-model
git checkout -- product-model
```

If you add another generated folder, add a matching `eol=lf` rule to `.gitattributes`.

## Commit messages

Use a short, imperative subject line ("Add change-feature command", "Raise vitest timeouts") and explain the reason in the body. Where practical, keep product-definition changes (events and the regenerated model) and tooling changes in separate commits.
