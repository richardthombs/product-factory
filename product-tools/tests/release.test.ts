import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
// @ts-expect-error The tarball script is plain JavaScript without type declarations.
import { filterTar } from "../scripts/tarball.mjs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { afterAll, describe, expect, inject, it } from "vitest";
import { EVENT_FORMAT_VERSION, EVENT_TYPES } from "../src/schemas/events.js";
import { packageInfo } from "../src/util/packageInfo.js";
import { REPO_ROOT, type CliRun } from "./helpers/cli.js";

const execFileAsync = promisify(execFile);
const SLOW = 300_000;
const RELEASE = path.join(REPO_ROOT, "product-tools", "scripts", "release.mjs");
const FIXTURE = path.join(REPO_ROOT, "product-tools", "scripts", "write-compatibility-fixture.mjs");
const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.splice(0).map((folder) => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

async function tempFolder(prefix: string): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(folder);
  return folder;
}

/** Runs a Node script without blocking this test worker. */
function runScript(script: string, args: string[], cwd: string): Promise<CliRun> {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ code: error ? Number((error as { code?: number }).code ?? 1) || 1 : 0, stdout, stderr }),
    );
  });
}

async function git(cwd: string, ...args: string[]): Promise<void> {
  await execFileAsync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd });
}

// The package packed for this test run, and its version, which the release repositories below are at.
const VERSION = packageInfo().version;
const TAG = `v${VERSION}`;
const NEXT_TAG = `v${VERSION.replace(/\d+$/, (patch) => String(Number(patch) + 1))}`;
const WOULD_PUBLISH = `Dry run: would publish @richardthombs/product-factory@${VERSION}`;

/** A repository at the packed package's version on main, optionally with that version's compatibility fixture. */
async function releaseRepository(options: { fixture: boolean }): Promise<string> {
  const root = await tempFolder("release-");
  await git(root, "init", "--quiet", "--initial-branch=main");
  await writeFile(path.join(root, "package.json"), `${JSON.stringify({ name: "@richardthombs/product-factory", version: VERSION }, null, 2)}\n`, "utf8");
  if (options.fixture) {
    await mkdir(path.join(root, "compatibility-fixtures", VERSION, "product-events"), { recursive: true });
    await writeFile(path.join(root, "compatibility-fixtures", VERSION, "product-events", "EVT-20260101-0001-product-created.yaml"), "id: EVT-20260101-0001\n", "utf8");
  }
  await git(root, "add", "-A");
  await git(root, "commit", "--quiet", "-m", `Release ${VERSION}`);
  return root;
}

describe("the release workflow's checks", () => {
  it("passes a tag that matches the package version and reaches the publish step in dry-run mode [TEST-181]", async () => {
    const root = await releaseRepository({ fixture: true });
    await git(root, "tag", TAG);
    const check = await runScript(RELEASE, ["check", "--tag", TAG], root);
    expect(check.code, check.stderr).toBe(0);
    const publish = await runScript(RELEASE, ["publish", "--tag", TAG, "--package", inject("packedPackage"), "--dry-run"], root);
    expect(publish.code, publish.stderr).toBe(0);
    expect(publish.stdout).toContain(WOULD_PUBLISH);
    expect(publish.stdout).toContain("--provenance --access public");
  });

  it("fails without reaching the publish step for a tag that does not match the version, or a tag not on main [TEST-182]", async () => {
    const mismatched = await releaseRepository({ fixture: true });
    await git(mismatched, "tag", NEXT_TAG);
    const wrongVersion = await runScript(RELEASE, ["publish", "--tag", NEXT_TAG, "--package", inject("packedPackage"), "--dry-run"], mismatched);
    expect(wrongVersion.code).not.toBe(0);
    expect(wrongVersion.stderr).toContain(`The tag ${NEXT_TAG} does not match the version in package.json, ${VERSION}. Nothing was published.`);
    expect(wrongVersion.stdout).not.toContain("would publish");

    const offMain = await releaseRepository({ fixture: true });
    await git(offMain, "checkout", "--quiet", "-b", "side");
    await git(offMain, "commit", "--quiet", "--allow-empty", "-m", "Not on main");
    await git(offMain, "tag", TAG);
    const notOnMain = await runScript(RELEASE, ["publish", "--tag", TAG, "--package", inject("packedPackage"), "--dry-run"], offMain);
    expect(notOnMain.code).not.toBe(0);
    expect(notOnMain.stderr).toContain(`The tag ${TAG} is on a commit that is not on main`);
    expect(notOnMain.stdout).not.toContain("would publish");
  });

  it("fails without a compatibility fixture for the tagged version, and passes with one [TEST-199]", async () => {
    const without = await releaseRepository({ fixture: false });
    await git(without, "tag", TAG);
    const missing = await runScript(RELEASE, ["publish", "--tag", TAG, "--package", inject("packedPackage"), "--dry-run"], without);
    expect(missing.code).not.toBe(0);
    expect(missing.stderr).toContain(`compatibility-fixtures/${VERSION}/ has no product events.`);
    expect(missing.stdout).not.toContain("would publish");

    const withFixture = await releaseRepository({ fixture: true });
    await git(withFixture, "tag", TAG);
    const present = await runScript(RELEASE, ["publish", "--tag", TAG, "--package", inject("packedPackage"), "--dry-run"], withFixture);
    expect(present.code, present.stderr).toBe(0);
    expect(present.stdout).toContain(WOULD_PUBLISH);
  });
});

describe("the release smoke test", () => {
  it(
    "installs the packed package into a new Git repository and uses it end to end [TEST-183]",
    async () => {
      const run = await runScript(RELEASE, ["smoke-test", "--package", inject("packedPackage")], REPO_ROOT);
      expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
      for (const step of [
        "installed the package into a new Git repository",
        "init recorded a product",
        "recorded a capability",
        "rebuilt the product model",
        "ran test-results",
        "started the review UI, loaded its page and projection, and stopped it",
      ]) {
        expect(run.stdout).toContain(`smoke test: ${step}`);
      }
    },
    SLOW,
  );

  it(
    "fails for a package without its built review UI, and the workflow publishes only after the smoke test passes [TEST-184]",
    async () => {
      const folder = await tempFolder("broken-package-");
      const broken = path.join(folder, "broken.tgz");
      await writeFile(broken, filterTar(await readFile(inject("packedPackage")), (name: string) => !name.startsWith("package/dist/review-ui/")));
      const run = await runScript(RELEASE, ["smoke-test", "--package", broken], REPO_ROOT);
      expect(run.code).not.toBe(0);
      expect(run.stdout).not.toContain("Smoke test passed.");
      expect(run.stdout).toContain("smoke test: ran test-results");
      expect(run.stderr).toMatch(/review UI/);

      const workflow = YAML.parse(await readFile(path.join(REPO_ROOT, ".github", "workflows", "release.yml"), "utf8"));
      expect(Object.keys(workflow.jobs)).toEqual(["release"]);
      const steps = workflow.jobs.release.steps as Array<{ run?: string; if?: string; "continue-on-error"?: boolean }>;
      const index = (text: string) => steps.findIndex((step) => step.run?.includes(text));
      const smoke = index("release.mjs smoke-test");
      const publish = index("release.mjs publish");
      expect(smoke).toBeGreaterThan(index("release.mjs check"));
      expect(smoke).toBeGreaterThan(index("npm test"));
      expect(publish).toBe(steps.length - 1);
      expect(publish).toBeGreaterThan(smoke);
      // Every step runs only when all before it succeeded.
      for (const step of steps) {
        expect(step.if).toBeUndefined();
        expect(step["continue-on-error"]).toBeUndefined();
      }
    },
    SLOW,
  );
});

describe("the compatibility fixture command", () => {
  it(
    "writes a sample store named after the package version, using every event type at that release's format version [TEST-198]",
    async () => {
      const out = await tempFolder("fixtures-");
      const run = await runScript(FIXTURE, ["--package", inject("packedPackage"), "--out", out], REPO_ROOT);
      expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
      const version = packageInfo().version;
      expect(await readdir(out)).toEqual([version]);

      const folder = path.join(out, version, "product-events");
      const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
      const events = await Promise.all(files.map(async (entry) => YAML.parse(await readFile(path.join(entry.parentPath, entry.name), "utf8"))));
      expect(new Set(events.map((event) => event.type))).toEqual(new Set(EVENT_TYPES));
      for (const event of events) {
        expect(event.format_version, event.id).toBe(EVENT_FORMAT_VERSION);
      }
    },
    SLOW,
  );
});
