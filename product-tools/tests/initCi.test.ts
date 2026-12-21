import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/config.js";
import { packageInfo } from "../src/util/packageInfo.js";
import { cleanEnv, runCli, runCliWithInput } from "./helpers/cli.js";

const INIT = "product-tools/src/cli/init.ts";
const WORKFLOW = ".github/workflows/product-factory.yml";
const AZURE = "azure-pipelines.yml";
const PINNED = `npx --yes @richardthombs/product-factory@${packageInfo().version} check`;
const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** A temporary Git repository on main, with line-ending conversion off and optionally an origin remote, configuration and package.json. */
async function repository(options: { origin?: string; platforms?: string[]; packageJson?: boolean } = {}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "init-ci-"));
  tempDirs.push(root);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.name", "Test User"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "core.autocrlf", "false"]);
  if (options.origin !== undefined) {
    git(root, ["remote", "add", "origin", options.origin]);
  }
  if (options.platforms !== undefined) {
    await writeFile(path.join(root, "product-factory.config.json"), `${JSON.stringify({ testResults: { platforms: options.platforms } }, null, 2)}\n`, "utf8");
  }
  if (options.packageJson) {
    await writeFile(path.join(root, "package.json"), `${JSON.stringify({ name: "my-app", private: true, scripts: { test: "vitest run" } }, null, 2)}\n`, "utf8");
  }
  return root;
}

async function runInit(root: string, args: string[]) {
  const run = await runCli(INIT, args, root);
  expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
  return run;
}

async function text(root: string, file: string): Promise<string> {
  return readFile(path.join(root, file), "utf8");
}

async function yaml(root: string, file: string): Promise<any> {
  return YAML.parse(await text(root, file));
}

/** The line that runs product-factory check, without the hook's "|| exit 1", which stops it when the check fails. */
function checkLine(fileText: string): string {
  const lines = fileText.split(/\r?\n/).filter((line) => /product-factory\S*( check|@\S+ check)/.test(line) && !line.trim().startsWith("#") && !line.includes("echo"));
  expect(lines, fileText).toHaveLength(1);
  return lines[0].trim().replace(/ \|\| exit 1$/, "");
}

/** Every file in the repository, outside .git, with its contents. */
async function files(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name);
    const relative = path.relative(root, full).replaceAll("\\", "/");
    if (entry.isFile() && !relative.startsWith(".git/")) {
      result[relative] = await readFile(full, "utf8");
    }
  }
  return result;
}

function hooksPath(root: string): string | undefined {
  try {
    return git(root, ["config", "--get", "core.hooksPath"]).trim();
  } catch {
    return undefined;
  }
}

describe("the pipeline init writes", () => {
  it("runs the hook's check command on pull requests with GitHub Actions, against the pull request's base branch [TEST-172]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    await runInit(root, ["--ci", "github-actions"]);
    const workflow = await yaml(root, WORKFLOW);
    expect(workflow.on).toHaveProperty("pull_request");
    const raw = await text(root, WORKFLOW);
    expect(checkLine(raw)).toBe(checkLine(await text(root, ".githooks/pre-push")));
    expect(checkLine(raw)).toBe(`${PINNED} --base "$base"`);
    const step = workflow.jobs.check.steps.find((candidate: { run?: string }) => candidate.run?.includes(" check --base"));
    expect(step.env.BASE).toContain("format('origin/{0}', github.base_ref)");
    expect(workflow.jobs.check.steps[0].with["fetch-depth"]).toBe(0);
  });

  it("runs the hook's check command on pull requests with Azure Pipelines, against the pull request's target branch [TEST-275]", async () => {
    const root = await repository();
    await runInit(root, ["--ci", "azure-pipelines"]);
    const pipeline = await yaml(root, AZURE);
    expect(pipeline.pr.branches.include).toEqual(["*"]);
    const raw = await text(root, AZURE);
    expect(checkLine(raw)).toBe(checkLine(await text(root, ".githooks/pre-push")));
    const check = pipeline.jobs.find((job: { job: string }) => job.job === "check");
    const step = check.steps.find((candidate: { bash?: string }) => candidate.bash?.includes(" check --base"));
    expect(step.bash).toContain('base="origin/${SYSTEM_PULLREQUEST_TARGETBRANCH#refs/heads/}"');
    expect(check.steps[0].fetchDepth).toBe(0);
  });

  it("leaves an existing azure-pipelines.yml unchanged and explains how to add the checks [TEST-276]", async () => {
    const root = await repository();
    const existing = "trigger:\n  - main\nsteps:\n  - script: make test\n";
    await writeFile(path.join(root, AZURE), existing, "utf8");
    const run = await runInit(root, ["--ci", "azure-pipelines"]);
    expect(await text(root, AZURE)).toBe(existing);
    expect(run.stdout).toContain(`${AZURE} already exists and is not Product Factory's, so init left it as it is.`);
    expect(run.stdout).toContain(`add a step that runs ${PINNED} --base`);
  });

  it("pins the exact version in the hook and workflow without creating a package.json [TEST-176]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    await runInit(root, ["--ci", "github-actions"]);
    expect(existsSync(path.join(root, "package.json"))).toBe(false);
    expect(await text(root, ".githooks/pre-push")).toContain(`${PINNED} --base`);
    expect(await text(root, WORKFLOW)).toContain(`${PINNED} --base`);
  });

  it("states MIT-0 in every file and block it writes other than the configuration file [TEST-186]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    await runInit(root, ["--ci", "github-actions"]);
    for (const file of ["AGENTS.md", ".gitattributes", WORKFLOW, ".githooks/pre-push", ".gitignore"]) {
      expect(await text(root, file), file).toContain("SPDX-License-Identifier: MIT-0");
    }
  });

  it("runs product-factory check in the hook and pipeline, and lists no checks of its own [TEST-194]", async () => {
    for (const [ci, file] of [
      ["github-actions", WORKFLOW],
      ["azure-pipelines", AZURE],
    ]) {
      const root = await repository({ origin: "https://github.com/octo/app.git" });
      await runInit(root, ["--ci", ci]);
      for (const written of [".githooks/pre-push", file]) {
        const content = await text(root, written);
        expect(checkLine(content), written).toContain(" check --base");
        for (const ownCheck of ["validate-events", "project-model", "rebuild", "reconcile-events", "branch-delta"]) {
          expect(content, `${written}: ${ownCheck}`).not.toContain(ownCheck);
        }
      }
    }
  });
});

describe("the platforms the pipeline tests on", () => {
  it("runs the GitHub Actions tests on Linux, Windows and macOS when all three are expected [TEST-233]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git", platforms: ["linux", "windows", "macos"] });
    await runInit(root, ["--ci", "github-actions"]);
    expect((await yaml(root, WORKFLOW)).jobs.test.strategy.matrix.os).toEqual(["ubuntu-latest", "windows-latest", "macos-latest"]);
  });

  it("runs the GitHub Actions tests on Linux alone when no platforms are expected [TEST-234]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    await runInit(root, ["--ci", "github-actions"]);
    expect((await yaml(root, WORKFLOW)).jobs.test.strategy.matrix.os).toEqual(["ubuntu-latest"]);
  });

  it("keeps each platform's test-events folder as an artifact the github-actions source finds [TEST-235]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git", platforms: ["linux", "windows"] });
    await runInit(root, ["--ci", "github-actions"]);
    const [source] = (await loadConfig(root)).testResults.sources;
    expect(source.type).toBe("github-actions");
    const steps = (await yaml(root, WORKFLOW)).jobs.test.steps as Array<{ uses?: string; if?: string; with?: Record<string, string> }>;
    const uploads = steps.filter((step) => step.uses?.startsWith("actions/upload-artifact@"));
    expect(uploads).toHaveLength(1);
    expect(uploads[0].if).toBe("always()");
    expect(uploads[0].with!.path).toBe("test-events/");
    expect(uploads[0].with!.name).toBe("test-events-${{ runner.os }}");
    expect(uploads[0].with!.name.startsWith(`${source.type === "github-actions" ? source.artifact : ""}-`)).toBe(true);
  });

  it("runs the Azure Pipelines tests on Linux, Windows and macOS agents when all three are expected [TEST-277]", async () => {
    const root = await repository({ platforms: ["linux", "windows", "macos"] });
    await runInit(root, ["--ci", "azure-pipelines"]);
    const test = (await yaml(root, AZURE)).jobs.find((job: { job: string }) => job.job === "test");
    expect(Object.values(test.strategy.matrix).map((entry) => (entry as { imageName: string }).imageName)).toEqual(["ubuntu-latest", "windows-latest", "macOS-latest"]);
    expect(test.pool.vmImage).toBe("$(imageName)");
  });

  it("runs the Azure Pipelines tests on a Linux agent alone when no platforms are expected [TEST-278]", async () => {
    const root = await repository();
    await runInit(root, ["--ci", "azure-pipelines"]);
    const test = (await yaml(root, AZURE)).jobs.find((job: { job: string }) => job.job === "test");
    expect(Object.values(test.strategy.matrix).map((entry) => (entry as { imageName: string }).imageName)).toEqual(["ubuntu-latest"]);
  });
});

describe("the CI system and test result source", () => {
  it("writes no pipeline and configures no test result source without --ci [TEST-280]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    await runInit(root, []);
    expect(existsSync(path.join(root, ".github"))).toBe(false);
    expect(existsSync(path.join(root, AZURE))).toBe(false);
    expect((await loadConfig(root)).testResults.sources).toEqual([]);
  });

  it("adds a github-actions source naming the origin repository, the workflow, its artifact and a token variable [TEST-281]", async () => {
    const root = await repository({ origin: "git@github.com:octo/app.git" });
    await runInit(root, ["--ci", "github-actions"]);
    expect(existsSync(path.join(root, WORKFLOW))).toBe(true);
    expect((await loadConfig(root)).testResults.sources).toEqual([
      { name: "github", type: "github-actions", repository: "octo/app", workflow: "product-factory.yml", artifact: "test-events", tokenVariable: "GITHUB_TOKEN" },
    ]);
  });

  it("writes the workflow but adds no source with --no-test-results-source [TEST-283]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    await runInit(root, ["--ci", "github-actions", "--no-test-results-source"]);
    expect(existsSync(path.join(root, WORKFLOW))).toBe(true);
    expect((await loadConfig(root)).testResults.sources).toEqual([]);
  });

  it("adds only the workflow and its source when run again with a CI system, and nothing more a third time [TEST-284]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    await runInit(root, []);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "Set up Product Factory"]);

    await runInit(root, ["--ci", "github-actions"]);
    expect(git(root, ["status", "--porcelain", "--untracked-files=all"]).trim().split("\n").sort()).toEqual([`?? ${WORKFLOW}`, "?? product-factory.config.json"]);
    expect((await loadConfig(root)).testResults).toEqual({ platforms: [], sources: [expect.objectContaining({ type: "github-actions", repository: "octo/app" })] });
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "Add the workflow"]);

    const again = await runInit(root, ["--ci", "github-actions"]);
    expect(git(root, ["status", "--porcelain", "--untracked-files=all"])).toBe("");
    expect(again.stdout).toContain("Nothing to do");
  });

  it("writes the workflow, adds no source and names the settings to add when the remote is not on GitHub or missing [TEST-285]", async () => {
    for (const origin of ["https://gitlab.com/octo/app.git", undefined]) {
      const root = await repository({ origin });
      const run = await runInit(root, ["--ci", "github-actions"]);
      expect(existsSync(path.join(root, WORKFLOW)), String(origin)).toBe(true);
      expect((await loadConfig(root)).testResults.sources).toEqual([]);
      expect(run.stdout).toContain(origin === undefined ? "the repository has no origin remote" : `the origin remote, ${origin}, is not on GitHub`);
      expect(run.stdout).toContain(
        'add this to testResults.sources in product-factory.config.json, with the GitHub repository in place of OWNER/NAME: {"name":"github","type":"github-actions","repository":"OWNER/NAME","workflow":"product-factory.yml","artifact":"test-events","tokenVariable":"GITHUB_TOKEN"}',
      );
    }
  });

  it("leaves an existing workflow file unchanged, still adds the source, and explains how to add the checks and keep the results [TEST-174] [TEST-286]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    const existing = "name: ours\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make test\n";
    await mkdir(path.join(root, ".github", "workflows"), { recursive: true });
    await writeFile(path.join(root, WORKFLOW), existing, "utf8");
    const run = await runInit(root, ["--ci", "github-actions"]);
    expect(await text(root, WORKFLOW)).toBe(existing);
    expect((await loadConfig(root)).testResults.sources).toEqual([expect.objectContaining({ type: "github-actions", repository: "octo/app", artifact: "test-events" })]);
    expect(run.stdout).toContain(`${WORKFLOW} already exists and is not Product Factory's, so init left it as it is.`);
    expect(run.stdout).toContain(`To check pull requests, add a job that runs ${PINNED} --base "origin/\${{ github.base_ref }}" after a checkout with fetch-depth: 0.`);
    expect(run.stdout).toContain("upload each platform's test-events folder with actions/upload-artifact as an artifact named test-events-${{ runner.os }}");
  });

  it("records the platforms given, in order, and none without --platform [TEST-287]", async () => {
    const root = await repository();
    await runInit(root, ["--platform", "linux", "--platform", "windows"]);
    expect((await loadConfig(root)).testResults.platforms).toEqual(["linux", "windows"]);

    const without = await repository();
    await runInit(without, []);
    expect((await loadConfig(without)).testResults.platforms).toEqual([]);
  });

  it("stops, naming the value and the allowed values, and changes nothing for an unknown CI system or platform [TEST-288]", async () => {
    for (const [args, value, allowed] of [
      [["--ci", "jenkins"], "'jenkins'", "github-actions, azure-pipelines"],
      [["--platform", "Windows XP"], "'Windows XP'", "linux, windows, macos"],
    ] as const) {
      const root = await repository();
      const run = await runCli(INIT, [...args], root);
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain(value);
      expect(run.stderr).toContain(allowed);
      expect(await readdir(root)).toEqual([".git"]);
      expect(hooksPath(root)).toBeUndefined();
    }
  });
});

describe("init --interactive", () => {
  const actor = ["--actor-type", "human", "--actor-id", "someone", "--occurred-at", "2027-01-01T00:00:00Z"];

  it("has the same effect as the equivalent options with scripted answers [TEST-289]", async () => {
    const asked = await repository();
    const run = await runCliWithInput(INIT, ["--interactive", ...actor], asked, { input: "My product\nWhat it is for.\nlinux, windows\nazure-pipelines\n\n" });
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain("Fetch this pipeline's test results with fetch-test-results? [Y/n]: ");

    const given = await repository();
    await runInit(given, ["--name", "My product", "--description", "What it is for.", "--platform", "linux", "--platform", "windows", "--ci", "azure-pipelines", ...actor]);

    expect(await files(asked)).toEqual(await files(given));
    expect(Object.keys(await files(asked))).toEqual(expect.arrayContaining([AZURE, "product-factory.config.json", "product-model/product.yaml"]));
    expect(hooksPath(asked)).toBe(hooksPath(given));
  });

  it("records no product, platforms, source or pipeline when every default is accepted, and completes the rest [TEST-290]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    const run = await runCliWithInput(INIT, ["--interactive"], root, { input: "\n\n\n" });
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(await readdir(path.join(root, "product-events"))).toEqual([]);
    expect(existsSync(path.join(root, "product-factory.config.json"))).toBe(false);
    expect(existsSync(path.join(root, ".github"))).toBe(false);
    expect(existsSync(path.join(root, AZURE))).toBe(false);
    for (const file of ["AGENTS.md", ".gitattributes", ".gitignore", ".githooks/pre-push"]) {
      expect(existsSync(path.join(root, file)), file).toBe(true);
    }
  });

  it("does not ask about a choice an option already made [TEST-291]", async () => {
    const root = await repository({ origin: "https://github.com/octo/app.git" });
    const run = await runCliWithInput(INIT, ["--interactive", "--ci", "github-actions"], root, { input: "\n\n\n" });
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).not.toContain("CI system to write a pipeline for");
    expect(run.stdout).toContain("Fetch this pipeline's test results with fetch-test-results? [Y/n]: ");
    expect((await loadConfig(root)).testResults.sources).toHaveLength(1);
  });

  it("asks nothing and never waits for input without --interactive [TEST-292]", async () => {
    const root = await repository();
    const run = await runCliWithInput(INIT, ["--ci", "github-actions"], root, { keepInputOpen: true, timeoutMs: 60_000 });
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    for (const question of ["Product name", "Platforms the tests", "CI system to write", "Fetch this pipeline's"]) {
      expect(run.stdout).not.toContain(question);
    }
  });
});
