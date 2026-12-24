# Configuring Product Factory

A repository can add an optional `product-factory.config.json` file at its root. Without the file, everything uses its default: the standard folders, test results only from runs on your own machine, and no particular platform expected.

The file is JSON, checked against the schema in [`product-tools/schemas/product-factory.config.v1.schema.json`](../product-tools/schemas/product-factory.config.v1.schema.json). Point `$schema` at it so your editor can check and complete the file. A command that finds a problem in the file stops and names the setting at fault. The review UI shows the problem instead of the model until it is fixed.

## The repository root

Commands, the review UI and the test reporter can run from any folder in the repository. Each walks up from the current folder to the nearest folder containing `product-factory.config.json`, a `product-events` folder or `.git`, and treats that folder as the repository root. Every folder below, and every relative path in the file, is relative to that root.

## Folders

Product Factory keeps five folders at the repository root. Name any of them in `folders` to keep it somewhere else:

| Setting | Holds | Default | Committed |
|---|---|---|---|
| `productEvents` | The product events, the product's history | `product-events` | Yes |
| `productModel` | The product model generated from the events | `product-model` | Yes |
| `testEvents` | Test run results | `test-events` | No |
| `branchDelta` | Reports from `branch-delta`, `derive-work-packages` and `reconcile-events` | `branch-delta` | No |
| `todoEvents` | The todo events, the todo list's history, kept apart from the product events | `todo-events` | Yes |

```json
{
  "$schema": "./product-tools/schemas/product-factory.config.v1.schema.json",
  "folders": {
    "productEvents": "docs/product/events",
    "productModel": "docs/product/model"
  }
}
```

Each folder must be inside the repository and must not be the repository root. No folder may contain another, because rebuilding replaces the whole product model folder. The `--events-root` and `--model-root` options of a command still take precedence for that command, and the `PRODUCT_TEST_EVENTS_DIR` environment variable takes precedence over `testEvents`.

If you move a folder that is already committed, move its files with `git mv` in the same commit as the change to `folders`.

## Files

Product Factory also writes one file it generates outside those folders: the todo list, `TODO.md` at the repository root, generated from the todo events. Name it in `files` to write it somewhere else:

| Setting | Holds | Default | Committed |
|---|---|---|---|
| `todoList` | The todo list generated from the todo events | `TODO.md` | Yes |

```json
{
  "$schema": "./product-tools/schemas/product-factory.config.v1.schema.json",
  "folders": { "todoEvents": "docs/todos/events" },
  "files": { "todoList": "docs/todos/TODO.md" }
}
```

The file must be inside the repository and outside every folder in `folders`: rebuilding replaces the product model folder, and the events folders hold only events. Run `init` again after moving it, so the line-ending rules name the new place.

## Platforms

Every test run records the operating system it ran on, and results from different platforms are never combined. In the review UI, every node shows one icon per platform, coloured by how many of the tests beneath it passed there the last time they ran: **green** when all passed, **yellow** when some did and **red** when none did. The numbers, such as *Linux: 3 of 4 tests passed*, are in each icon's tooltip and are read out by screen readers. A failed, incomplete, skipped or never-run test all count as not passed.

List the operating systems your tests should run on, and every node shows an icon for each of them, in the order listed. A listed platform without a result for a test counts that test as not passed there. Runs on platforms you have not listed are ignored, and `npm run test-results` says how many.

```json
{
  "$schema": "./product-tools/schemas/product-factory.config.v1.schema.json",
  "testResults": {
    "platforms": ["linux", "windows", "macos"]
  }
}
```

A test scenario that cannot apply to one of these platforms can exclude it, for example `npm run create-test -- … --exclude-platform windows`. It then counts towards nothing on that platform, and the review UI shows that platform as not applicable, in grey.

Leave `platforms` out to expect no particular platform. Each node then shows an icon only for the platforms that actually ran tests beneath it, still counting every test beneath it, and a node whose tests have never run anywhere shows a red Never run.

Results from runs recorded before platforms were count on every listed platform; with none listed, they are shown as an unrecorded platform. Whether every acceptance criterion has tests is shown once, as a red No tests or a yellow Partial coverage, apart from the platform icons.

## Test result sources

`npm run fetch-test-results` copies test runs from each listed source into `test-events/imported/<source name>/`, unchanged. Imported runs count like your own, and the review UI names the source each result came from. An open review UI shows them straight away, without a reload. Running it again copies only runs it has not copied before. If one source fails, the others are still fetched, and the command exits with an error.

No source is used unless you list one: Product Factory never fetches results from anywhere by default.

Each source needs a `name`, used to label its results, and a `type`. The types are `folder` and `github-actions`. Every CI source fetches only the runs for the commit you have checked out, and reads its token from an environment variable you name, never from the file. A source for Azure Pipelines is planned but not yet available.

### A folder

Any folder of test run files, such as a shared drive or artifacts you downloaded yourself. A relative `path` is relative to the repository root.

```json
{
  "testResults": {
    "sources": [
      { "name": "shared", "type": "folder", "path": "../shared-test-events" }
    ]
  }
}
```

### GitHub Actions

Downloads the test-events artifacts that runs of a workflow kept for the commit you have checked out.

```json
{
  "testResults": {
    "sources": [
      {
        "name": "github",
        "type": "github-actions",
        "repository": "owner/repository",
        "workflow": "ci.yml",
        "artifact": "test-events",
        "tokenVariable": "GITHUB_TOKEN"
      }
    ]
  }
}
```

- `workflow` is the workflow's file name in `.github/workflows/`.
- `artifact` is the name the workflow gives the uploaded `test-events` folder. Artifacts named this followed by a hyphen, such as `test-events-Linux` and `test-events-Windows`, are fetched too, so each platform of a matrix can keep its own.
- `tokenVariable` names the environment variable holding a GitHub token that can read the repository's Actions artifacts. GitHub requires a token to download artifacts, even from public repositories. Never put the token itself in the file: it is read from the variable when the command runs and sent only to GitHub.
- `apiUrl` is optional. Set it to your server's API address, such as `https://github.example.com/api/v3`, for GitHub Enterprise Server.

## All together

This repository's own configuration expects all three platforms and fetches results from its CI:

```json
{
  "$schema": "./product-tools/schemas/product-factory.config.v1.schema.json",
  "testResults": {
    "platforms": ["linux", "windows", "macos"],
    "sources": [
      {
        "name": "github",
        "type": "github-actions",
        "repository": "richardthombs/product-factory",
        "workflow": "product-model.yml",
        "artifact": "test-events",
        "tokenVariable": "GITHUB_TOKEN"
      }
    ]
  }
}
```

The configuration file is licensed MIT-0, so you can copy these examples freely.
