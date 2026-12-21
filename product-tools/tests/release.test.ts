import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
// @ts-expect-error The tarball script is plain JavaScript without type declarations.
import { extractTar, filterTar } from "../scripts/tarball.mjs";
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
function runScript(script: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<CliRun> {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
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
    // With provenance only where npm can record it: when GitHub Actions runs the release.
    const onGitHub = await runScript(RELEASE, ["publish", "--tag", TAG, "--package", inject("packedPackage"), "--dry-run"], root, { ...process.env, GITHUB_ACTIONS: "true" });
    expect(onGitHub.code, onGitHub.stderr).toBe(0);
    expect(onGitHub.stdout).toContain(WOULD_PUBLISH);
    expect(onGitHub.stdout).toContain("--provenance --access public");
    const elsewhere = await runScript(RELEASE, ["publish", "--tag", TAG, "--package", inject("packedPackage"), "--dry-run"], root, { ...process.env, GITHUB_ACTIONS: "" });
    expect(elsewhere.code, elsewhere.stderr).toBe(0);
    expect(elsewhere.stdout).toContain(WOULD_PUBLISH);
    expect(elsewhere.stdout).not.toContain("--provenance");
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

      // The smoke test runs inside the release rehearsal (TEST-340 shows it comes before publishing),
      // and the job that publishes needs the rehearsal to have passed.
      const { verify, publish } = await releaseWorkflowJobs();
      expect(verify.steps.some((step) => step.run?.includes("release.mjs run") && step.run.includes("--dry-run"))).toBe(true);
      expect(publish.needs).toBe("verify");
    },
    SLOW,
  );
});

type WorkflowStep = { run?: string; uses?: string; if?: string; with?: Record<string, unknown>; "continue-on-error"?: boolean };
type WorkflowJob = { needs?: string | string[]; "runs-on": string; strategy?: { matrix: { os: string[] } }; steps: WorkflowStep[] };

async function releaseWorkflowJobs(): Promise<{ verify: WorkflowJob; publish: WorkflowJob; jobs: Record<string, WorkflowJob> }> {
  const workflow = YAML.parse(await readFile(path.join(REPO_ROOT, ".github", "workflows", "release.yml"), "utf8"));
  return { verify: workflow.jobs.verify, publish: workflow.jobs.publish, jobs: workflow.jobs };
}

/**
 * A release repository holding the packed package's files, tagged at its version
 * with its compatibility fixture, whose test and build scripts are quick stand-ins,
 * so the whole release command can run without running this test suite inside itself.
 */
async function packageRepository(options: { failingTests: boolean; tagged?: boolean }): Promise<string> {
  const root = await tempFolder("release-command-");
  extractTar(await readFile(inject("packedPackage")), root);
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  manifest.scripts = { test: `node stand-in.mjs tests${options.failingTests ? " fail" : ""}`, build: "node stand-in.mjs build" };
  await writeFile(path.join(root, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  await writeFile(
    path.join(root, "stand-in.mjs"),
    'const [step, fail] = process.argv.slice(2);\nconsole.log(`stand-in ${step} ran`);\nprocess.exit(fail ? 1 : 0);\n',
    "utf8",
  );
  await mkdir(path.join(root, "compatibility-fixtures", VERSION, "product-events"), { recursive: true });
  await writeFile(path.join(root, "compatibility-fixtures", VERSION, "product-events", "EVT-20260101-0001-product-created.yaml"), "id: EVT-20260101-0001\n", "utf8");
  await git(root, "init", "--quiet", "--initial-branch=main");
  await git(root, "add", "-A");
  await git(root, "commit", "--quiet", "-m", `Release ${VERSION}`);
  if (options.tagged !== false) {
    await git(root, "tag", TAG);
  }
  return root;
}

const RELEASE_STEPS = ["running the checks", "running the tests", "building", "packing", "smoke testing the packed package", "publishing (dry run)"];

describe("the release command", () => {
  it(
    "runs the checks, tests, build, pack and smoke test in order, then says what it would publish, with --dry-run [TEST-340]",
    async () => {
      const root = await packageRepository({ failingTests: false });
      // Keeping the package in a folder that does not exist yet, as the release workflow does on a fresh checkout.
      const kept = path.join(root, "release");
      const run = await runScript(RELEASE, ["run", "--tag", TAG, "--dry-run", "--keep-package", kept], root);
      expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
      expect(await readdir(kept)).toEqual([`richardthombs-product-factory-${VERSION}.tgz`]);
      const positions = RELEASE_STEPS.map((step) => run.stdout.indexOf(`release: ${step}\n`));
      expect(positions.every((position) => position >= 0), run.stdout).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      expect(run.stdout).toContain("stand-in tests ran");
      expect(run.stdout).toContain("stand-in build ran");
      expect(run.stdout).toContain("Smoke test passed.");
      expect(run.stdout.trimEnd().split("\n").at(-1)).toContain(WOULD_PUBLISH);
      expect(run.stdout).not.toContain("Published ");
    },
    SLOW,
  );

  it("stops at a failing step, running none of the later ones and publishing nothing [TEST-341]", async () => {
    const root = await packageRepository({ failingTests: true });
    const run = await runScript(RELEASE, ["run", "--tag", TAG, "--dry-run"], root);
    expect(run.code).not.toBe(0);
    expect(run.stdout).toContain("release: running the tests\n");
    expect(run.stderr).toContain("release: stopped while running the tests, so nothing was published");
    for (const later of ["building", "packing", "smoke testing", "publishing"]) {
      expect(run.stdout).not.toContain(`release: ${later}`);
    }
    expect(run.stdout).not.toContain("would publish");
  }, SLOW);

  it(
    "rehearses the release of an untagged checkout with --rehearse, running every step but publishing [TEST-343]",
    async () => {
      const root = await packageRepository({ failingTests: false, tagged: false });
      expect((await execFileAsync("git", ["tag", "--list"], { cwd: root })).stdout.trim()).toBe("");
      const run = await runScript(RELEASE, ["run", "--rehearse"], root);
      expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
      const steps = RELEASE_STEPS.slice(0, -1);
      const positions = steps.map((step) => run.stdout.indexOf(`release: ${step}\n`));
      expect(positions.every((position) => position >= 0), run.stdout).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      expect(run.stdout).toContain("stand-in tests ran");
      expect(run.stdout).toContain("Smoke test passed.");
      expect(run.stdout).not.toContain("release: publishing");
      expect(run.stdout).not.toContain("would publish");
      expect(run.stdout.trimEnd().split("\n").at(-1)).toBe("release: rehearsal finished; there is no publish step, so nothing was published.");

      // The rehearsal checks the version's compatibility fixture.
      await rm(path.join(root, "compatibility-fixtures"), { recursive: true });
      const withoutFixture = await runScript(RELEASE, ["run", "--rehearse"], root);
      expect(withoutFixture.code).not.toBe(0);
      expect(withoutFixture.stderr).toContain(`compatibility-fixtures/${VERSION}/ has no product events.`);
      expect(withoutFixture.stdout).not.toContain("release: running the tests");
    },
    SLOW,
  );

  it("can be started by hand to rehearse without a tag, and then never publishes [TEST-344]", async () => {
    const workflow = YAML.parse(await readFile(path.join(REPO_ROOT, ".github", "workflows", "release.yml"), "utf8"));
    expect(workflow.on).toHaveProperty("workflow_dispatch");
    expect(workflow.on.push.tags).toEqual(["v*.*.*"]);
    const { verify, publish } = await releaseWorkflowJobs();
    const rehearsal = verify.steps.find((step) => step.run?.includes("release.mjs run"))!.run!;
    const handStarted = rehearsal.split("\n").filter((line) => line.includes("release.mjs run --rehearse"));
    expect(handStarted).toHaveLength(1);
    expect(handStarted[0]).not.toContain("--tag");
    expect(rehearsal).toMatch(/if \[ "\$\{\{ github\.event_name \}\}" = "push" \]; then\s+node product-tools\/scripts\/release\.mjs run --tag [^\n]+--dry-run[^\n]*\n\s*else\s+node product-tools\/scripts\/release\.mjs run --rehearse/);
    expect((publish as WorkflowJob & { if?: string }).if).toBe("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')");
  });

  it("rehearses the release on Linux, Windows and macOS in the workflow, and publishes once, after all three [TEST-342]", async () => {
    const { verify, publish, jobs } = await releaseWorkflowJobs();
    expect(verify.strategy?.matrix.os).toEqual(["ubuntu-latest", "windows-latest", "macos-latest"]);
    expect(verify["runs-on"]).toBe("${{ matrix.os }}");
    const rehearsals = verify.steps.filter((step) => step.run?.includes("release.mjs run"));
    expect(rehearsals).toHaveLength(1);
    expect(rehearsals[0].run).toContain("--dry-run");

    // Exactly one job publishes: once, on one platform, after the rehearsal on every platform.
    const publishing = Object.entries(jobs).filter(([, job]) => job.steps.some((step) => step.run?.includes("release.mjs publish") && !step.run.includes("--dry-run")));
    expect(publishing.map(([name]) => name)).toEqual(["publish"]);
    expect(publish.needs).toBe("verify");
    expect(publish.strategy).toBeUndefined();
    expect(publish["runs-on"]).toBe("ubuntu-latest");
    for (const step of [...verify.steps, ...publish.steps]) {
      expect(step["continue-on-error"]).toBeUndefined();
    }
  });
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
