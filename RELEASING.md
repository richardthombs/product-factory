# Releasing Product Factory

Product Factory is published to npm as [`@richardthombs/product-factory`](https://www.npmjs.com/package/@richardthombs/product-factory) by [`.github/workflows/release.yml`](.github/workflows/release.yml) when a version tag such as `v1.2.3` is pushed. Only the repository owner tags and publishes.

## What the release workflow checks

The workflow runs these steps in order on Linux, and each runs only if every step before it succeeded, so nothing is published unless all pass:

1. `release.mjs check`: the tag is `v` followed by the version in `package.json`, the tagged commit is on `main`, and `compatibility-fixtures/<version>/` holds product events.
2. `npm test`. The tag must be on `main`, whose CI has already run the tests on Linux, Windows and macOS.
3. Build and pack the package.
4. `release.mjs smoke-test`: installs the packed package into a new temporary Git repository, runs `init` with a product, records a capability, rebuilds, runs `test-results`, and starts the review UI, loads its page, script and projection, and stops it.
5. `release.mjs publish`: repeats the checks, confirms the packed package has the tagged version, and runs `npm publish --provenance --access public` on that same packed file.

Every step of [`product-tools/scripts/release.mjs`](product-tools/scripts/release.mjs) can be run locally; `publish --dry-run` says what it would publish without publishing.

## Releasing a version

1. On a branch, set the version in `package.json` (`npm version <x.y.z> --no-git-tag-version`), merge it to `main`, and wait for CI on `main` to pass.
2. On `main`, pack the package and write its compatibility fixture:

   ```bash
   npm pack --pack-destination ..
   npm run write-compatibility-fixture -- --package ../richardthombs-product-factory-<x.y.z>.tgz
   ```

   This writes `compatibility-fixtures/<x.y.z>/`: a sample product history using every event type, recorded only with that package's own commands, at fixed times so the same package always writes the same files. Every later release's tests validate and rebuild it, so histories written by this release keep loading. A released version's fixture must never change; `--replace` rewrites one only for a version not yet released.
3. Commit the fixture through a pull request, merge it to `main`, and wait for CI to pass.
4. Tag that commit on `main` and push the tag:

   ```bash
   git tag v<x.y.z>
   git push origin v<x.y.z>
   ```

5. Watch the release workflow. If it fails, nothing was published: fix the cause on `main`, delete the tag locally and on GitHub, and tag again.

## Setting up publishing (once)

The workflow publishes through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), with no npm token stored in GitHub. It needs npm 11.5.1 or later, which Node.js 24 includes.

1. Make sure the `@richardthombs` scope exists on npm, as your user scope or an organisation, with two-factor authentication on.
2. npm can only add a trusted publisher to a package that exists, so publish the very first version, 0.1.0, by hand from its tag, after the same checks:

   ```bash
   git checkout v0.1.0
   npm ci
   node product-tools/scripts/release.mjs check --tag v0.1.0
   npm test
   npm run build
   npm pack --ignore-scripts --pack-destination release
   node product-tools/scripts/release.mjs smoke-test --package release/richardthombs-product-factory-0.1.0.tgz
   npm publish release/richardthombs-product-factory-0.1.0.tgz --access public
   ```

   (A hand publish has no provenance statement; later releases from the workflow do.)

   Then push the tag (`git push origin v0.1.0`). This starts the release workflow, which runs every check, the tests and the smoke test, and is then **expected to fail at "Publish to npm"**, because npm already has 0.1.0 and never lets a published version be overwritten. That failure is safe: the version you published by hand stays as it is, and the earlier steps confirm the tagged commit passes everything. The workflow does not skip versions npm already has, so that a tag pointing at different code from what was published always shows up as a failed run.
3. On npmjs.com, open the package's settings and add a trusted publisher: GitHub Actions, owner `richardthombs`, repository `product-factory`, workflow `release.yml`.
4. Release every later version with a tag, as above. Optionally, in the package's settings, then require trusted publishing and disallow tokens.
