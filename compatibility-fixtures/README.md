# Compatibility fixtures

Each folder holds a sample product history, in `product-events/`, that a release of Product Factory wrote. The tests validate and rebuild every folder here with the current code, and check that not a byte of it changes, so product histories written by earlier releases keep loading (`product-tools/tests/compatibility.test.ts`). The test finds the folders itself; adding one needs no change to it.

- `<version>/`: written by that release's own commands with `npm run write-compatibility-fixture -- --package <packed package>`, using every event type. The release workflow refuses to publish a version without its folder. See [RELEASING.md](../RELEASING.md).
- `pre-release/`: events copied unchanged from this repository's own early history, recorded before the first release, including a test scenario in the older `TestCreated` shape that names a test file and test.

Never edit these files: a fixture is only useful while it is exactly what was written.
