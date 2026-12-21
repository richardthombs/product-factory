import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { PREPARE_SCRIPT } from "../src/init/packageJson.js";
import { packageInfo } from "../src/util/packageInfo.js";
import { cleanEnv, runCli } from "./helpers/cli.js";
import { installPackedPackage, PACKAGE_NAME, type InstalledPackage } from "./helpers/installedPackage.js";
import { npm } from "./helpers/npm.js";

const execFileAsync = promisify(execFile);
const SLOW = 300_000;
const tempDirs: string[] = [];
let installed: InstalledPackage;

beforeAll(async () => {
  installed = await installPackedPackage();
}, SLOW);

afterAll(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
  await installed?.remove();
});

async function git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args, { cwd, env: cleanEnv() });
}

/** git, reporting a failure instead of throwing, as for a push a hook rejects. */
function tryGit(cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, env: cleanEnv(), encoding: "utf8" }, (error, stdout, stderr) =>
      resolve({ code: error ? Number((error as NodeJS.ErrnoException & { code?: number }).code ?? 1) || 1 : 0, stdout, stderr }),
    );
  });
}

async function tempFolder(prefix: string): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(folder);
  return folder;
}

/** A temporary Git repository on main with line-ending conversion off, optionally with a package.json. */
async function repository(options: { packageJson?: Record<string, unknown> | string } = {}): Promise<string> {
  const root = await tempFolder("init-hook-");
  await git(root, ["init", "-q", "-b", "main"]);
  await git(root, ["config", "user.name", "Test User"]);
  await git(root, ["config", "user.email", "test@example.com"]);
  await git(root, ["config", "core.autocrlf", "false"]);
  if (options.packageJson !== undefined) {
    const text = typeof options.packageJson === "string" ? options.packageJson : `${JSON.stringify(options.packageJson, null, 2)}\n`;
    await writeFile(path.join(root, "package.json"), text, "utf8");
  }
  return root;
}

function runInit(root: string, args: string[] = []) {
  return runCli("product-tools/src/cli/init.ts", args, root);
}

async function hooksPath(root: string): Promise<string | undefined> {
  const run = await tryGit(root, ["config", "--get", "core.hooksPath"]);
  return run.code === 0 ? run.stdout.trim() : undefined;
}

/**
 * A repository using the installed package, as another repository would: its
 * package.json and node_modules, a bare remote holding its first commit, and
 * init run from the package with a product.
 */
async function repositoryWithRemote(): Promise<{ root: string; remote: string }> {
  const remote = path.join(await tempFolder("init-remote-"), "remote.git");
  await execFileAsync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  const root = await repository({ packageJson: await readFile(path.join(installed.root, "package.json"), "utf8") });
  await symlink(path.join(installed.root, "node_modules"), path.join(root, "node_modules"), "junction");
  await writeFile(path.join(root, ".gitignore"), "node_modules\n", "utf8");
  await git(root, ["remote", "add", "origin", remote]);
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "First commit"]);
  await git(root, ["push", "-q", "origin", "main"]);

  const init = await installed.run(["init", "--name", "My product", "--description", "What it is for."], root);
  expect(init.code, init.stderr).toBe(0);
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "Set up Product Factory"]);
  const push = await tryGit(root, ["push", "origin", "main"]);
  expect(push.code, push.stderr).toBe(0);
  expect(`${push.stdout}${push.stderr}`).toContain("All checks passed");
  return { root, remote };
}

async function remoteMain(remote: string): Promise<string> {
  return (await execFileAsync("git", ["rev-parse", "main"], { cwd: remote })).stdout.trim();
}

describe("the pre-push hook", () => {
  it(
    "blocks a push to the default branch with an invalid product event, leaving the remote unchanged [TEST-170]",
    async () => {
      const { root, remote } = await repositoryWithRemote();
      const before = await remoteMain(remote);
      await mkdir(path.join(root, "product-events", "2027", "01", "01"), { recursive: true });
      await writeFile(path.join(root, "product-events", "2027", "01", "01", "EVT-20270101-0001-capability-added.yaml"), "id: EVT-20270101-0001\ntype: CapabilityAdded\n", "utf8");
      await git(root, ["add", "-A"]);
      await git(root, ["commit", "-q", "-m", "An invalid event"]);

      const push = await tryGit(root, ["push", "origin", "main"]);

      expect(push.code).not.toBe(0);
      expect(push.stderr).toContain("Check failed: the product events are not valid.");
      expect(push.stderr).toContain("EVT-20270101-0001");
      expect(await remoteMain(remote)).toBe(before);
    },
    SLOW,
  );

  it(
    "blocks a push whose committed model is out of date, and lets it through once the rebuilt model is committed [TEST-171]",
    async () => {
      const { root, remote } = await repositoryWithRemote();
      const before = await remoteMain(remote);
      await createCapability({ name: "Plan work", description: "Planning.", eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") });
      await git(root, ["add", "product-events"]);
      await git(root, ["commit", "-q", "-m", "An event without its model"]);
      await git(root, ["checkout", "--", "product-model"]);
      await git(root, ["clean", "-q", "-fd", "product-model"]);

      const rejected = await tryGit(root, ["push", "origin", "main"]);
      expect(rejected.code).not.toBe(0);
      expect(rejected.stderr).toContain("Check failed: the committed product model is out of date.");
      expect(await remoteMain(remote)).toBe(before);

      const rebuilt = await installed.run(["rebuild"], root);
      expect(rebuilt.code, rebuilt.stderr).toBe(0);
      await git(root, ["add", "-A"]);
      await git(root, ["commit", "-q", "-m", "The rebuilt model"]);
      const accepted = await tryGit(root, ["push", "origin", "main"]);
      expect(accepted.code, accepted.stderr).toBe(0);
      expect(await remoteMain(remote)).not.toBe(before);
    },
    SLOW,
  );

  it("leaves an existing pre-push hook unchanged and explains the line to add [TEST-173]", async () => {
    // A pre-push hook of the repository's own in .githooks, where Git already runs hooks from.
    const own = await repository();
    await mkdir(path.join(own, ".githooks"));
    await writeFile(path.join(own, ".githooks", "pre-push"), "#!/bin/sh\necho our own checks\n", "utf8");
    await git(own, ["config", "core.hooksPath", ".githooks"]);
    const ownRun = await runInit(own);
    expect(ownRun.code, ownRun.stderr).toBe(0);
    expect(await readFile(path.join(own, ".githooks", "pre-push"), "utf8")).toBe("#!/bin/sh\necho our own checks\n");
    expect(ownRun.stdout).toContain(".githooks/pre-push already exists and is not Product Factory's");
    expect(ownRun.stdout).toContain(`npx --yes ${PACKAGE_NAME}@${packageInfo().version} check --base origin/main || exit 1`);

    // A pre-push hook in Git's own hooks folder.
    const gitHooks = await repository();
    const hookPath = path.join(gitHooks, ".git", "hooks", "pre-push");
    await writeFile(hookPath, "#!/bin/sh\necho our own checks\n", "utf8");
    const gitHooksRun = await runInit(gitHooks);
    expect(gitHooksRun.code, gitHooksRun.stderr).toBe(0);
    expect(await readFile(hookPath, "utf8")).toBe("#!/bin/sh\necho our own checks\n");
    expect(gitHooksRun.stdout).toContain('.githooks/pre-push "$@" || exit 1');
  });
});

describe("the pinned version", () => {
  it("adds the package to devDependencies at the exact version and a prepare script, keeping the rest of package.json [TEST-175]", async () => {
    const original = { name: "my-app", version: "1.0.0", scripts: { test: "vitest" }, dependencies: { react: "^19.0.0" }, devDependencies: { typescript: "^5.0.0" } };
    const root = await repository({ packageJson: `${JSON.stringify(original, null, 4)}\n` });

    const run = await runInit(root);

    expect(run.code, run.stderr).toBe(0);
    const expected = {
      ...original,
      scripts: { prepare: PREPARE_SCRIPT, test: "vitest" },
      devDependencies: { [PACKAGE_NAME]: packageInfo().version, typescript: "^5.0.0" },
    };
    expect(await readFile(path.join(root, "package.json"), "utf8")).toBe(`${JSON.stringify(expected, null, 4)}\n`);
    expect(packageInfo().version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it(
    "adds a prepare script that turns the hook on in a fresh clone, and leaves an existing one alone, naming what to add [TEST-337]",
    async () => {
      const root = await repository({ packageJson: { name: "my-app", private: true } });
      const run = await runInit(root);
      expect(run.code, run.stderr).toBe(0);
      await git(root, ["add", "-A"]);
      await git(root, ["commit", "-q", "-m", "Set up Product Factory"]);
      const clone = path.join(await tempFolder("init-clone-"), "clone");
      await execFileAsync("git", ["clone", "-q", root, clone]);
      expect(await hooksPath(clone)).toBeUndefined();
      npm(["run", "prepare"], clone);
      expect(await hooksPath(clone)).toBe(".githooks");

      const withPrepare = await repository({ packageJson: { name: "my-app", private: true, scripts: { prepare: "husky" } } });
      const preparedRun = await runInit(withPrepare);
      expect(preparedRun.code, preparedRun.stderr).toBe(0);
      expect(JSON.parse(await readFile(path.join(withPrepare, "package.json"), "utf8")).scripts.prepare).toBe("husky");
      expect(preparedRun.stdout).toContain(`package.json already has a prepare script, which init left as it is. Add "${PREPARE_SCRIPT}" to it`);
    },
    SLOW,
  );
});

describe("Product Factory's own repository", () => {
  it("does not add the package to its own package.json as a dependency of itself [TEST-339]", async () => {
    const original = `${JSON.stringify({ name: PACKAGE_NAME, version: "0.1.0", scripts: { test: "vitest run" } }, null, 2)}\n`;
    const root = await repository({ packageJson: original });
    const run = await runInit(root);
    expect(run.code, run.stderr).toBe(0);
    expect(await readFile(path.join(root, "package.json"), "utf8")).toBe(original);
    expect(run.stderr).toContain("package.json is Product Factory's own package, which does not pin itself");
  });
});

describe("existing Git hooks", () => {
  it("never changes where Git runs hooks from when hooks already run elsewhere, and explains how to add the check [TEST-338]", async () => {
    // Hooks that run from another folder, as Husky sets up.
    const husky = await repository();
    await mkdir(path.join(husky, ".husky"));
    await writeFile(path.join(husky, ".husky", "pre-commit"), "#!/bin/sh\nnpm test\n", "utf8");
    await git(husky, ["config", "core.hooksPath", ".husky"]);
    const huskyRun = await runInit(husky);
    expect(huskyRun.code, huskyRun.stderr).toBe(0);
    expect(await hooksPath(husky)).toBe(".husky");
    expect(await readFile(path.join(husky, ".husky", "pre-commit"), "utf8")).toBe("#!/bin/sh\nnpm test\n");
    expect(existsSync(path.join(husky, ".githooks", "pre-push"))).toBe(true);
    expect(huskyRun.stdout).toContain("Git runs this repository's hooks from .husky, so init did not point it at .githooks");
    expect(huskyRun.stdout).toContain('.githooks/pre-push "$@" || exit 1');

    // An active hook in Git's own hooks folder.
    const active = await repository();
    const preCommit = path.join(active, ".git", "hooks", "pre-commit");
    await writeFile(preCommit, "#!/bin/sh\nnpm test\n", "utf8");
    const activeRun = await runInit(active);
    expect(activeRun.code, activeRun.stderr).toBe(0);
    expect(await hooksPath(active)).toBeUndefined();
    expect(await readFile(preCommit, "utf8")).toBe("#!/bin/sh\nnpm test\n");
    expect(existsSync(path.join(active, ".githooks", "pre-push"))).toBe(true);
    expect(activeRun.stdout).toContain("This repository has active Git hooks in .git/hooks (pre-commit)");
  });
});
