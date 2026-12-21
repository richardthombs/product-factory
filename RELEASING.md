# Releasing Product Factory

Product Factory is published to npm as [`@richardthombs/product-factory`](https://www.npmjs.com/package/@richardthombs/product-factory) by [`.github/workflows/release.yml`](.github/workflows/release.yml) when a version tag such as `v1.2.3` is pushed. Only the repository owner tags and publishes.

## The release command

```bash
npm run release -- --tag v<x.y.z> [--dry-run]
```

The same command runs the whole release on Linux, Windows and macOS, in PowerShell, Command Prompt or any Unix shell. It runs these steps in order and stops at the first that fails, publishing nothing:

1. **Checks** (`release.mjs check`): the tag is `v` followed by the version in `package.json`, the tagged commit is on `main`, and `compatibility-fixtures/<version>/` holds product events.
2. **Tests**: `npm test`.
3. **Build**: `npm run build`.
4. **Pack**: `npm pack`. `--keep-package <folder>` keeps the packed package there; otherwise it goes to a temporary folder.
5. **Smoke test** (`release.mjs smoke-test`): installs the packed package into a new temporary Git repository, runs `init` with a product, records a capability, rebuilds, runs `test-results`, and starts the review UI, loads its page, script and projection, and stops it.
6. **Publish** (`release.mjs publish`): repeats the checks, confirms the packed package has the tagged version, and runs `npm publish --access public` on that same packed file. When GitHub Actions runs it, it adds `--provenance`, so npm records where the package was built; npm cannot do that anywhere else.

With `--dry-run`, the command does everything but publish, and ends by saying what it would publish.

`npm run release -- --rehearse` rehearses the release of what you have checked out before you tag it: it checks that the compatibility fixture for the version in `package.json` exists, then runs the tests, build, pack and smoke test. It has no publish step. Each step can also be run on its own; see [`product-tools/scripts/release.mjs`](product-tools/scripts/release.mjs).

## The release workflow

[`.github/workflows/release.yml`](.github/workflows/release.yml) runs when a tag such as `v1.2.3` is pushed:

1. **`verify`**, on Linux, Windows and macOS at once: `npm run release -- --tag <tag> --dry-run`. The Linux job keeps the package it packed and smoke tested.
2. **`publish`**, once, on Linux, only if all three passed: publishes the package the Linux job kept, after repeating the checks, through npm trusted publishing, with provenance.

To check that the release process works without releasing anything, start the workflow by hand: on GitHub, open **Actions**, choose **release**, click **Run workflow** and pick the branch, usually `main`. The `verify` jobs then rehearse the release of that branch with `--rehearse` on all three platforms, and the `publish` job is skipped.

## Releasing a version

On an up-to-date `main`, with nothing uncommitted and the GitHub CLI (`gh`) signed in, run:

```bash
npm run release -- <x.y.z>
```

It does the whole release and tells you how it ended:

1. **Checks, changing nothing if any fails:** you are on `main`, with no uncommitted changes, matching `origin/main`; the version is higher than the one in `package.json`; npm does not have it; its tag does not exist; and CI passed on `main` for this commit (it waits if CI is still running).
2. **Sets the version** in `package.json` and `package-lock.json`.
3. **Builds, packs, and writes the version's compatibility fixture** from that package (see step 2 of the steps by hand below).
4. **Commits** both to `main` as "Release <x.y.z>".
5. **Pushes `main`.** The pre-push hook runs the checks and the tests. If the push fails, `main` is put back as it was and no tag is created.
6. **Tags `v<x.y.z>` and pushes the tag**, which starts the release workflow.
7. **Watches the workflow**, and ends with "Published <x.y.z> to npm as @richardthombs/product-factory." or with the step that failed and a link to the run.

If it fails after the tag is pushed, nothing is published. Fix the cause on `main` as usual, then run the same command again. Because `package.json` already has that version and npm does not, it resumes: it rewrites the fixture if the package now writes it differently, commits any change, moves the tag to the new commit, and releases again. It never moves the tag of a version npm has.

### Releasing a version by hand

The same release, one step at a time:

1. On a branch, set the version in `package.json` (`npm version <x.y.z> --no-git-tag-version`), merge it to `main`, and wait for CI on `main` to pass.
2. On `main`, pack the package and write its compatibility fixture:

   ```bash
   npm pack --pack-destination ..
   npm run write-compatibility-fixture -- --package ../richardthombs-product-factory-<x.y.z>.tgz
   ```

   This writes `compatibility-fixtures/<x.y.z>/`: a sample product history using every event type, recorded only with that package's own commands, at fixed times so the same package always writes the same files. Every later release's tests validate and rebuild it, so histories written by this release keep loading. A released version's fixture must never change; `--replace` rewrites one only for a version not yet released.
3. Commit the fixture through a pull request, merge it to `main`, and wait for CI to pass.
4. Rehearse the release, on your computer with `npm run release -- --rehearse`, or on all three platforms by starting the release workflow by hand. Then tag that commit on `main`:

   ```bash
   git tag v<x.y.z>
   ```

5. Push the tag (`git push origin v<x.y.z>`) and watch the release workflow. If it fails, nothing was published: fix the cause on `main`, delete the tag locally and on GitHub, and tag again.

Tests replace `gh` and `npm view` in `npm run release -- <x.y.z>` with Node scripts named in `PRODUCT_FACTORY_RELEASE_GH` and `PRODUCT_FACTORY_RELEASE_REGISTRY`, and shorten its waits with `PRODUCT_FACTORY_RELEASE_POLL_MS`.

## Setting up publishing (once)

The workflow publishes through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), with no npm token stored in GitHub. It needs npm 11.5.1 or later, which Node.js 24 includes.

1. Make sure the `@richardthombs` scope exists on npm, as your user scope or an organisation, with two-factor authentication on.
2. npm can only add a trusted publisher to a package that exists, so publish the very first version, 0.1.0, from your own computer, on Windows, macOS or Linux, after the steps above up to and including the tag:

   ```bash
   npm login
   npm run release -- --tag v0.1.0
   ```

   (A publish from your own computer has no provenance statement; later releases from the workflow do.)

   Then push the tag (`git push origin v0.1.0`). This starts the release workflow, which rehearses the release on all three platforms and is then **expected to fail at "Publish to npm"**, because npm already has 0.1.0 and never lets a published version be overwritten. That failure is safe: the version you published stays as it is, and the rehearsals confirm the tagged commit passes everything on every platform. The workflow does not skip versions npm already has, so that a tag pointing at different code from what was published always shows up as a failed run.
3. On npmjs.com, open the package's settings and add a trusted publisher: GitHub Actions, owner `richardthombs`, repository `product-factory`, workflow `release.yml`.
4. Release every later version with `npm run release -- <x.y.z>`, as above. Optionally, in the package's settings, then require trusted publishing and disallow tokens.
