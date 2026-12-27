product-factory-template-version: 2
## Product Factory

<!-- SPDX-License-Identifier: MIT-0 -->

This repository records how its product is meant to behave with [Product Factory](https://github.com/richardthombs/product-factory).

- `{{productEvents}}/` holds the product events: the accepted history of every product change, and the only thing that changes the product.
- `{{productModel}}/` holds the product model, generated from the events. Read it to understand the product as it is now.

### Rules

1. Never write, edit or delete files in `{{productEvents}}/` or `{{productModel}}/` by hand. Change the product with the commands below; they write one event per change, allocate IDs and rebuild the model.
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

A test scenario has an ID such as `TEST-012` under one acceptance criterion. The test code that implements it puts the ID in square brackets in the test's name, for example `it("exports a plan [TEST-012]", ...)`. With the Product Factory vitest reporter, each run records results in `{{testEvents}}/`, which is not committed.
