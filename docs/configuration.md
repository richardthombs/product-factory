# Configuring Product Factory

A repository can add an optional `product-factory.config.json` file at its root. Without the file, everything uses its default: test results come only from runs on your own machine, and no particular platform is expected.

The file is JSON, checked against the schema in [`product-tools/schemas/product-factory.config.v1.schema.json`](../product-tools/schemas/product-factory.config.v1.schema.json). Point `$schema` at it so your editor can check and complete the file. A command that finds a problem in the file stops and names the setting at fault. The review UI shows the problem instead of the model until it is fixed.

## Platforms

Every test run records the operating system it ran on, and results from different platforms are never combined. List the operating systems your tests should run on, and every node in the review UI shows one result for each of them, in the order listed: an icon for the platform, then its result, such as Passed on Windows and Failed on macOS. A listed platform with no result for a test shows Never run. Runs on platforms you have not listed are ignored, and `npm run test-results` says how many.

```json
{
  "$schema": "./product-tools/schemas/product-factory.config.v1.schema.json",
  "testResults": {
    "platforms": ["linux", "windows", "macos"]
  }
}
```

Leave `platforms` out to expect no particular platform. Each node then shows a result only for the platforms that actually ran the tests beneath it, and a test that has never run anywhere shows Never run without a platform.

Results from runs recorded before platforms were count on every listed platform; with none listed, they are shown as an unrecorded platform. Whether every acceptance criterion has tests is shown once, as No tests or Partial coverage, apart from the platform results.

## Test result sources

`npm run fetch-test-results` copies test runs from each listed source into `test-events/imported/<source name>/`, unchanged. Imported runs count like your own, and the review UI names the source each result came from. Running it again copies only runs it has not copied before. If one source fails, the others are still fetched, and the command exits with an error.

Each source needs a `name`, used to label its results, and a `type`.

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
