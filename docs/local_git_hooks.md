# Local Git Hooks for Gating Merges to `main`

## Purpose

This repository can be locally configured to gate pushes or local merge commits targeting `main`.

These hooks are intended to catch stale product-event proposals before they are pushed or merged locally.

They are helpful for local discipline, but they do **not** replace CI.

CI should still be treated as the authoritative merge gate.

---

## Hooks Provided

The repository includes two local hook scripts under `.githooks/`:

- `.githooks/pre-push`
- `.githooks/pre-merge-commit`

---

## Install

The hooks are enabled automatically when you run `npm install`: the npm `prepare` script runs `product-tools/scripts/install-git-hooks.mjs`, which sets this clone's `core.hooksPath` to `.githooks`.

To enable them manually instead, from the repository root:

```bash
git config core.hooksPath .githooks
```

This is a local Git setting for your clone.

You can verify it with:

```bash
git config --get core.hooksPath
```

Expected output:

```text
.githooks
```

---

## `pre-push`

### When it runs

Git runs `pre-push` before refs are pushed to a remote.

### What this hook does

The hook is the one `product-factory init` writes into every repository, between `# BEGIN product-factory pre-push` and `# END product-factory pre-push`, with this repository's own steps before and after it. Change the block in `templates/pre-push.sh`, not here; `npm run init` then updates it.

1. **Before the block** (this repository only): `node product-tools/scripts/run-built.mjs --version` builds the package if `dist/` is older than the sources, so the block runs the command built from this checkout.
2. **The block** works out the remote's default branch (`main` if it cannot tell) and lets any push that does not update it through. For a push to it, it fetches that branch and runs:

   ```bash
   npx --no -- product-factory check --base <remote>/main || exit 1
   ```

   `check` validates the product events, rebuilds the product model into a temporary folder, fails if it differs from the committed `product-model/`, and reconciles against the remote's `main`. If it fails, the hook stops and the push is blocked.
The hook does not run the test suite. CI runs it on Linux, Windows and macOS after every push, and running it here as well made each push to `main` take several minutes.

If any step fails, the push is blocked.

### Intended use

Use this to stop local pushes to `main` when:

- product events are invalid
- generated product-model output is stale
- reconciliation against the latest remote `main` is not clean

---

## `pre-merge-commit`

### When it runs

Git runs `pre-merge-commit` before creating a merge commit.

### What this hook does

This hook only gates merge commits created while `HEAD` is on:

```text
main
```

When merging into local `main`, it runs:

```bash
git fetch origin main --quiet
npm run rebuild
git diff --exit-code --ignore-cr-at-eol -- product-model
npm run reconcile-events -- --base origin/main
```

The `git diff` step compares the rebuilt model with the staged merge result, so it fails if the merge left `product-model/` out of date with the merged events.

`pre-merge-commit` only runs when `git merge` creates a merge commit without conflicts. It does not run for fast-forward merges, for merges where conflicts are resolved and committed manually, or for rebases. `pre-push` still checks those changes when they are pushed to `main`.

Like `pre-push`, it leaves the test suite to CI.

If any step fails, the merge commit is blocked.

### Intended use

Use this to stop local merges into `main` when:

- product-model regeneration is stale or broken
- reconciliation against the latest accepted `origin/main` is not clean

---

## Configuration

Both hooks support simple environment overrides.

### Target branch

Default:

```text
main
```

Override with:

```bash
GIT_MAIN_GATE_BRANCH=<branch>
```

### Remote used by `pre-merge-commit`

Default:

```text
origin
```

Override with:

```bash
GIT_MAIN_GATE_REMOTE=<remote>
```

`pre-push` uses the remote Git passes to the hook.

---

## Important Notes

1. These hooks are local-only.
2. They are active once `core.hooksPath` is set, which `npm install` does automatically.
3. The hook files are stored with the executable bit set and, through `.gitattributes`, are always checked out with LF line endings so they run under any `sh`.
4. They can be bypassed locally (for example with `git push --no-verify`), so CI must still enforce:

```bash
npm run reconcile-events -- --base origin/main
```

5. The reconciliation command currently behaves as follows:
   - clean reconciliation: exits successfully and produces no stdout/stderr or artifacts
   - non-clean reconciliation: exits non-zero, writes a stdout message, and writes reconciliation artifacts under `branch-delta/`

---

## Recommended Policy

Use these hooks for local discipline, but treat CI as the real merge gate.

Recommended CI command:

```bash
npm test
npm run rebuild
npm run reconcile-events -- --base origin/main
```
