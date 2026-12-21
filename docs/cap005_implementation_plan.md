# CAP-005 implementation plan: Use Product Factory in other repositories

This plan delivers CAP-005 in seven parts (part 3 is split into 3a and 3b), one pull request each. Each part is merged into `main`, with its CI results imported, before the next part starts. The order follows the dependencies: later parts use what earlier parts build.

The specification is in `product-model/`: FEAT-029 to FEAT-034, with 31 requirements, 107 acceptance criteria and 106 test scenarios. TEST-201 to TEST-221 are already built, because they belong to FEAT-018 or REQ-078. That leaves **97 scenarios to build**, including TEST-313, the port-in-use scenario added during the review of part 3.

## Decisions

These are the recommended answers. Parts that depend on a decision do not start until it is approved.

| # | Decision | Recommendation | Alternatives |
|---|---|---|---|
| D1 | `init --ci azure-pipelines`, whose results source is FEAT-039, which is deferred | Write the Azure pipeline, add no results source, and explain that the source is not available yet. This is the AC-250 behaviour. TEST-282 waits for FEAT-039. | Build FEAT-039 first (8 more tests). Or reject `azure-pipelines`, which means rewording REQ-095. |
| D2 | Build tooling | `tsc` compiles to `dist/`; `vite build` builds the review UI into `dist/review-ui/`. No new dependencies. | A bundler such as tsup: a smaller package and slightly faster start, but one more dependency. |
| D3 | Supported Node versions | 24 and later (`engines.node: ">=24"`), the version CI tests. The owner chose this over 22 and later, which CI would not have tested. | `>=22`, with an extra Node 22 test job. |
| D4 | Publishing | npm trusted publishing from GitHub Actions, so no npm token is stored. The package stays `"private": true` until part 7, so it cannot be published by accident. Nobody pushes a version tag or publishes without the owner's go-ahead. | An `NPM_TOKEN` repository secret. |
| D5 | Name of the event-format field (REQ-075) | `format_version: 1` in the event envelope, next to `id` and `type`. Events without it are version 1 and are never rewritten. | `schema_version`, which the test result events already use, but which could be confused with them. |
| D6 | Recognising hand-edited blocks (AC-165, AC-261, AC-269) | The BEGIN line records the block's version and a short hash of the text `init` wrote. If the text no longer matches the hash, it was edited by hand and is left alone unless `--replace-edited-blocks` is given. | Compare the text with every version `init` has ever written. This needs all old templates kept in the package. |
| D8 | Which files are LGPL (REQ-071) | The vitest reporter and every module it imports, worked out by a test from the reporter's imports, state LGPL-3.0-or-later; everything else states GPL-3.0-or-later. Otherwise the reporter would need GPL code to work. | Only the reporter's own file, which would leave it effectively GPL. |
| D9 | Browser for TEST-180 | `playwright-core` as a development dependency, driving the Chrome or Edge already installed. No browser download. | jsdom, which does not load fonts or images. |
| D7 | How other clones get the pre-push hook (AC-166, AC-170) | `init` writes `.githooks/pre-push` (committed) and sets `core.hooksPath` for this clone. If the repository has a `package.json`, `init` also adds a `prepare` script that sets `core.hooksPath`, so `npm install` enables the hook in every clone. Without a `package.json`, `init` explains the one `git config` command each clone needs. | Write `.git/hooks/pre-push` only. It is not shared, so other clones would push unchecked. |

## How every part is delivered

1. **Review the part's specification** before building. If a criterion is wrong or unclear, show the current and proposed text and get approval before recording any change.
2. Create a branch, set the part's features to `in_delivery` with `--actor-id claude-opus-5.5`, and commit.
3. Build the part and its tests. Test names carry `[TEST-nnn]`. Tests use temporary repositories, never this repository's own events or model.
4. Run `npm test`, `npx tsc -p tsconfig.json`, `npm run rebuild` and `npm run reconcile-events -- --base main`.
5. Update the docs the part affects: `product-tools/README.md`, `docs/configuration.md` and `AGENTS.md`.
6. Set the features that are complete to `implemented`, commit, and open a pull request labelled `AI-generated`. When CI passes on all three platforms, ask before merging.
7. After the merge, wait for the `main` CI run, import its results, and confirm with `npm run test-results` that they are labelled `main`.

Capability status: CAP-005 goes from `shaping` to `scoped` when this plan is approved, to `partially_delivered` after part 1, and to `delivered` after part 7.

## Part 1: Folder locations and running from any folder

**Features:** FEAT-030 (REQ-062, REQ-063; REQ-078 is already built). **Size:** medium. **Scenarios:** TEST-152 to TEST-157.

Everything else depends on this. Today, 26 source files assume the default folders and the current folder.

- Add `findRepositoryRoot(start)`. It walks up from `start` to the nearest folder that contains `product-factory.config.json`, `product-events` or `.git`.
- Add `folders` to the configuration file and its JSON Schema: `productEvents`, `productModel`, `testEvents` and `branchDelta`. They are relative to the repository root and default to the standard names.
- Add `resolveWorkspace(cwd)`, which returns the root, the configuration and the absolute folder paths. An invalid configuration stops with an error naming the problem, before anything is written (AC-156).
- Every CLI entry point, the review server and the vitest reporter use `resolveWorkspace` instead of the default folder names. The `--events-root` and `--model-root` options keep working and take precedence.
- `branch-delta`, `reconcile-events` and `derive-work-packages` read the base branch's events from the configured folder, not a hard-coded `product-events/`.

**Risks:** missing one hard-coded path. Mitigation: a test runs every command from a subfolder of a repository that uses non-default folder names, and checks that nothing appears in the default folders.

## Part 2: Event format version and unknown events

**Features:** REQ-072 and REQ-075 (FEAT-033). **Size:** small. **Scenarios:** TEST-188, TEST-189, TEST-195, TEST-196. TEST-197 needs `--version`, so it is built in part 3, and TEST-187 needs compatibility fixtures, so it is built in part 7.

This must be in place before any release writes events.

- Every command that writes an event records `format_version: 1` (D5). The schema accepts events without the field as version 1, and existing events are not rewritten.
- Add `SUPPORTED_EVENT_FORMAT_VERSION`. An event with a newer version, or an event type the tool does not know, stops every command with a message naming the file, the version or type it does not recognise, and suggesting an upgrade. Today an unknown type is reported as a general validation error.

**Risks:** branch-delta and reconcile comparisons treat the new field as a change. Mitigation: a test where the base branch has no `format_version` and the branch adds new events.

## Part 3: One packaged command

**Features:** FEAT-029 (REQ-059 to REQ-061), FEAT-032 (REQ-068), and the licence files of REQ-071 (FEAT-033). **Size:** large, so it is delivered in two pull requests:

- **3a:** the build, the single command, the Node check, the reporter export and the licence files. **Scenarios:** TEST-142 to TEST-148, TEST-150, TEST-151, TEST-197.
- **3b:** `review` served from the built files. **Scenarios:** TEST-177 to TEST-180, TEST-313.

TEST-149 and TEST-185 check the `init` templates, and TEST-141 checks that `--help` lists `init`, so all three are built in part 4b.

**Specification changes approved in the review of part 3:**
- TEST-142: the first line of `--version` is exactly the package version; the second gives the event format version (TEST-197).
- TEST-177: tests never use port 5180, so it runs the review UI on a free port and checks that `--help` names 5180 as the default.
- A new criterion and scenario under REQ-068: if the port is in use, `review` stops with a message naming the port and how to choose another. No command can add a criterion to an existing requirement, so `create-acceptance-criterion` was specified and built first (FEAT-009), and part 3b recorded them with it as AC-277 and TEST-313. An earlier attempt wrote the criterion's event by hand; it was removed before merging, and events are never written by hand.

- **Package metadata.** Set `name` to `@richardthombs/product-factory`, with `bin` (`product-factory`), `exports` (`./vitest`, `./package.json`), `engines` (D3), `files`, `license` and `peerDependencies` (an optional `vitest`). Keep `"private": true` until part 7 (D4). Move React and React DOM to `devDependencies`, since they are only bundled into the UI.
- **Build (D2).** Add `tsconfig.build.json`, which emits only `src` code to `dist/`, and `npm run build`, which also runs `vite build`. `prepack` runs the build. Schemas and templates are found from the package root instead of paths relative to the source files, so they work from `dist/`.
- **One command.** Add `product-factory <sub-command>`. Each CLI file exports `main(argv): Promise<number>` instead of running when it is imported. The copied argument parsers become one shared module, and options and exit codes stay the same (AC-149). `--help` lists every sub-command, and `--version` prints the package version and the newest event-format version.
- **Node check.** The entry point checks `process.versions.node` before loading anything else, so even an old Node prints the supported versions instead of a syntax error (AC-152).
- **`review` sub-command.** It serves the built files from `dist/review-ui/` with a small static file handler, so Vite is not needed. This repository's `npm run review-ui` keeps Vite for development. AC-172 is checked by recording every request the page makes in a headless browser (D9). A port that is already in use stops the command with a message naming it (AC-277). The UI already loads nothing from other sites.
- **Reporter.** `@richardthombs/product-factory/vitest` exports `ProductTestReporter`, compiled.
- **Licences.** Add `LICENSE` (GPL-3.0), `COPYING.LESSER` (LGPL-3.0, for the reporter and the modules it imports, D8) and `LICENSE-MIT-0` (templates and schemas), each with SPDX headers in the files it covers.
- **Tests.** Most tests run `node dist/.../product-factory.js` after one build per test file. One test packs the package with `npm pack` and checks its contents (TEST-149, TEST-150). One test installs the tarball into a temporary repository with a vitest project, which needs the npm registry (TEST-148).

**Risks:**
- Building in tests is slow, especially on Windows. Mitigation: a vitest global setup builds once per run.
- `npm install` in tests needs the network. Mitigation: only TEST-148 does it, and it uses the npm cache that CI already restores.

## Part 4: `check` and the core of `init`

**Features:** FEAT-031 (REQ-064, REQ-065, REQ-067, REQ-074, REQ-097, REQ-099, the hook half of REQ-066, and AC-176). **Size:** large, so it is built in two pull requests, 4a and 4b. TEST-176, TEST-186 and TEST-194 run `init --ci`, which part 5 adds, so they moved there.

The review before building found three gaps, and the owner approved new criteria for them:

- **AC-300 / TEST-336:** `check` passes, saying there is nothing to check yet, in a repository with no product events, so `init` without a product does not block every push.
- **AC-301 / TEST-337, and TEST-175 reworded:** with a `package.json`, `init` adds a `prepare` script that turns the hook on whenever `npm install` runs, and leaves an existing `prepare` script alone, explaining what to add.
- **AC-302 / TEST-338:** `init` never changes which folder Git runs hooks from when hooks already run from another folder or from `.git/hooks`, because that would silently switch those hooks off; it writes `.githooks/pre-push` and explains how to call the check from the existing hooks.

Design choices the owner accepted:

- `check` projects the model into a temporary folder and compares it with the model in `HEAD`, so it never changes the working folder (TEST-193).
- The hook checks only pushes to the remote's default branch, like this repository's own hook.
- `init` stages the hook with the executable bit, so it runs on Linux and macOS even when committed from Windows.
- Each block's BEGIN line holds the block's own template version and a hash of its text (D6), so upgrading the package does not rewrite unchanged blocks.
- With `--name`, `init` refuses before changing anything if product events already exist (TEST-162).
- Empty `product-events` and `product-model` folders are not committed until a product is recorded; Git does not record empty folders.

### Part 4a: `check`, delimited blocks and the core of `init`

**Scenarios:** TEST-158 to TEST-169, TEST-192, TEST-193, TEST-293 to TEST-299, TEST-301 to TEST-306, TEST-336.

- **`check --base <branch>`.** It validates the events, projects the model into a temporary folder and compares it with the committed one, and reconciles against the base branch. If one of these fails, it names the check that failed and exits non-zero. With no product events, it passes and says there is nothing to check yet.
- **Delimited blocks (D6).** One module handles BEGIN and END comment blocks for any file. It finds a block, recognises incomplete or duplicated delimiters, recognises hand-edited text, and replaces only the text between the delimiters. AGENTS.md uses HTML comments; `.gitattributes` and `.gitignore` use `#` comments. Templates live in `templates/`, and each states that it is MIT-0 (AC-176).
- **`init`.** It stops if the folder is not a Git repository. It creates the events and model folders and the three blocks (the `.gitattributes` and `.gitignore` rules name the configured folders). `--name` and `--description` record the product. Running `init` again changes nothing (AC-158).
- **TEST-299 (line endings).** It is run with `core.autocrlf=true` in the temporary repository. Then it checks out again and compares bytes.

### Part 4b: the hook, version pinning and the package

**Scenarios:** TEST-141, TEST-149, TEST-170, TEST-171, TEST-173, TEST-175, TEST-185, TEST-337, TEST-338.

- **The hook.** `init` writes `.githooks/pre-push` running `product-factory check` (D7), turns it on unless hooks already run from elsewhere (AC-302), and never overwrites an existing hook; it explains how to add the check instead.
- **Version pinning (REQ-067).** With a `package.json`, `init` adds the package to `devDependencies` at the exact running version and adds the `prepare` script (AC-301). Without one, the hook runs `npx --yes @richardthombs/product-factory@X.Y.Z check`.
- **The package** includes the templates (TEST-149) and states each licence (TEST-185), and `--help` lists `init` (TEST-141).
- **Found while building 4b:** reconciliation refused a base branch with no product events, so the first push of a new repository was always blocked; such a base branch now has nothing to conflict with. TypeScript dropped the SPDX line of 13 compiled files, so the build now restores it. Where hooks already run from elsewhere (AC-302), `init` adds no `prepare` script either, since it would point Git at `.githooks` on the next `npm install`.

## Part 5: CI pipelines and interactive `init`

**Features:** FEAT-031 (the pipeline half of REQ-066, REQ-082, REQ-095, REQ-096). **Size:** medium. **Scenarios:** TEST-172, TEST-174, TEST-176, TEST-186, TEST-194, TEST-233 to TEST-235, TEST-275 to TEST-292. TEST-282 waits for FEAT-039 (D1). TEST-176, TEST-186 and TEST-194 moved here from part 4, because they run `init --ci`.

- **`--ci github-actions`** writes `.github/workflows/product-factory.yml`. It has a test matrix for each expected platform (Linux only if none are configured), keeps the `test-events-<OS>` artifact, and has a job that runs `product-factory check`. It adds a `github-actions` source, taking the repository's location from the `origin` remote.
- **`--ci azure-pipelines`** writes `azure-pipelines.yml` in the same shape, then follows D1.
- **`--platform`** (repeatable), **`--no-test-results-source`**, and errors that list the allowed values (AC-253).
- If the remote is not hosted by the chosen CI system, `init` still writes the pipeline, adds no source, and explains which settings to add (AC-250). An existing pipeline file is left as it is; the source is still added, and `init` explains how to keep the results (AC-251).
- **`--interactive`** uses `node:readline` and asks only about choices not given as options. Tests drive it through stdin. Without `--interactive`, `init` never reads stdin (TEST-292 checks this by giving it an open stdin that never ends).
- **Pipeline tests** check the generated YAML (jobs, matrix, artifact names, the `check` step) instead of running real CI. TEST-172 and TEST-275 check that the pipeline runs `product-factory check` on pull requests.
- **Decisions from the part 5 review:** TEST-284 was reworded to use GitHub Actions, because D1 adds no Azure Pipelines source; TEST-279 waits for FEAT-039 with TEST-282, for the same reason. Interactive mode still asks whether to fetch Azure Pipelines results, and explains that no source can be added yet. Without a `package.json`, the Run tests step fails until replaced, rather than passing without running anything. The pipeline is one block, like the hook. `check` also runs on pushes to the default branch: on GitHub against the commit before the push, on Azure Pipelines against nothing, since it has no such commit. `init` explains the Azure Repos build validation policy. `--platform` never replaces platforms already configured. The GitHub source is `github`, `product-factory.yml`, `test-events`, `GITHUB_TOKEN`. `init` explains how to add the vitest reporter, and, when it pins the version in `package.json`, to run `npm install` so the lock file matches.

## Part 6: This repository uses its own package

**Features:** FEAT-034 (REQ-073, REQ-098, REQ-100). **Size:** medium. **Scenarios:** TEST-190, TEST-191, TEST-300, TEST-307.

- The npm scripts call the built command (`node dist/.../product-factory.js <sub-command>`) after `npm run build`, which `prepare` also runs. The CI `validate-and-project` job builds, then runs `product-factory check`.
- `AGENTS.md` is split. The general instructions become the block `init` writes, and this repository's own instructions stay outside it. The same applies to `.gitattributes` and `.gitignore`.
- **Line endings (decision 5 from the earlier discussion).** All 1,085 event files are already stored with LF line endings in Git, so adding `product-events/** eol=lf` changes no stored content. Only working copies on Windows may need checking out again. The commit is checked with `git add --renormalize` and must show no event file changes.
- This repository's own pre-push hook still runs `npm test` before `check`. That command stays outside the generated hook text, or the hook is kept as this repository's own file, as AC-168 allows.

- **Decisions from the part 6 review:** the npm scripts build automatically when `dist/` is stale (a build takes about 5 seconds), rather than stopping. `npm run review-ui` stays on the sources. Each shared file starts with `init`'s block, and holds this repository's own content outside it: rules every repository needs go inside the block, rules only this repository needs (such as `bin/* eol=lf`) outside, so TEST-300 was reworded to name the `bin/` rule. `init` does not pin Product Factory in its own package (AC-303, TEST-339), because npm cannot install a package into itself. CI keeps `product-model.yml`; its `validate-and-project` job builds and runs the built `check`.

**Risks:** this repository's commands then need a build first. Mitigation: `prepare` builds, and the scripts tell you to run `npm run build` if `dist/` is missing or older than the sources.

## Part 7: Release

**Features:** FEAT-033 (REQ-069, REQ-070, REQ-076, and TEST-187 of REQ-072). **Size:** medium. **Scenarios:** TEST-181 to TEST-184, TEST-187, TEST-198 to TEST-200.

- **Compatibility fixtures.** `npm run write-compatibility-fixture -- --package <tarball>` uses only that package's commands to write `compatibility-fixtures/<version>/`, using every event type. A test validates and projects every fixture with the current code (TEST-187, TEST-200). The first fixture is written by 0.1.0.
- **Smoke test.** `scripts/smoke-test.mjs` installs the packed package into a new temporary Git repository, runs `init`, records a product and a capability, rebuilds, runs `test-results`, and starts and stops `review` (AC-174). It can also be run locally.
- **`.github/workflows/release.yml`.** It runs when a `vX.Y.Z` tag is pushed. It checks that the tag is on `main`, that it matches `package.json`, and that a fixture for that version exists. Then it runs the tests, the build, the pack and the smoke test, and only then `npm publish --provenance --access public` through trusted publishing (D4). The checks are scripts with their own tests, because GitHub Actions itself cannot run in tests.
- Remove `"private": true`.
- **Decisions from the part 7 review:** a `pre-release` fixture holds six events copied unchanged from this repository's early history, including an old-shape `TestCreated`, for TEST-187. `release.mjs` has `check`, `smoke-test` and `publish` (with `--dry-run`), and `publish` repeats the checks. The release workflow first tested on Linux only; REQ-111 later added `npm run release`, one command for the whole release on Linux, Windows and macOS, which the workflow runs with `--dry-run` on all three before a single publish job. Fixtures hold product events only, written at fixed times. The first version is published by hand from its tag, then npm's trusted publisher is added (see `RELEASING.md`).
- **Owner actions.** Set up the `@richardthombs` npm scope and the trusted publisher. npm may require the very first version to be published by hand before a trusted publisher can be added. Then push the first tag. I will prepare everything, but I will not push a tag or publish.

## Out of scope

- FEAT-039, Azure Pipelines test results (deferred). With D1, TEST-282 stays unbuilt and FEAT-031 shows partial coverage until FEAT-039 is built.
- Speeding up commands on large repositories (the generated model is rewritten in full).
- The shelved rewording tooling: `--reason` on `change-*` commands, refusing identical text, and deprecating requirements, acceptance criteria and tests.

## Summary

| Part | Features | Scenarios | Depends on | Owner input needed |
|---|---|---|---|---|
| 1 Folders and root | FEAT-030 | 6 | none | none |
| 2 Event format version | FEAT-033 (REQ-072, REQ-075) | 4 | none | D5 |
| 3a Packaged command | FEAT-029, REQ-071 licence files | 10 | 1, 2 | D2, D3, D8 |
| 3b Packaged review UI | FEAT-032 | 5 | 3a | D9 |
| 4 `check` and `init` core | FEAT-031, TEST-141, TEST-149, TEST-185 | 38 | 1, 3 | D6, D7 |
| 5 CI and interactive `init` | FEAT-031 | 22 (21 built) | 4 | D1 |
| 6 Self-hosting | FEAT-034 | 4 | 3, 4 | none |
| 7 Release | FEAT-033 | 8 | 3 to 6 | D4, npm scope, first tag |

That makes 97 scenarios. 96 are built in these parts; TEST-282 waits for FEAT-039.
