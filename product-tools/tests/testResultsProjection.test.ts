import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { changeTest } from "../src/commands/changeTest.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createRequirement } from "../src/commands/createRequirement.js";
import { createTest } from "../src/commands/createTest.js";
import { deprecateFeature } from "../src/commands/deprecateFeature.js";
import { setFeatureStatus } from "../src/commands/setFeatureStatus.js";
import { replayEvents } from "../src/projection/replay.js";
import { createGitFacts, loadGitFacts, type GitFacts } from "../src/testResults/gitFacts.js";
import { currentPlatform, operatingSystemName, validateTestResultEvent } from "../src/testResults/events.js";
import { projectTestResults, UNRECORDED_PLATFORM, type NodeTestStatus, type ProjectTestResultsOptions, type TestResultsProjection } from "../src/testResults/projectResults.js";
import { TestRunWriter } from "../src/testResults/writer.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { listFilesRecursive } from "../src/util/fs.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement, createRequirementWithCriteria } from "./helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const COMMIT_A = "a".repeat(40);
const COMMIT_B = "b".repeat(40);

/**
 * A model with:
 * - FEAT-001 / REQ-001: AC-001 (TEST-001, TEST-002), AC-002 (TEST-003), AC-003 (no test)
 * - FEAT-001 / REQ-002: AC-004 (TEST-004)
 */
async function modelStore() {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-results-"));
  tempDirs.push(root);
  const eventsRoot = path.join(root, "product-events");
  const modelRoot = path.join(root, "product-model");
  const testEventsDir = path.join(root, "test-events");
  mkdirSync(testEventsDir);
  const common = { eventsRoot, modelRoot };

  await createProduct({ name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z", ...common });
  await createCapability({ name: "C", description: "Capability.", occurredAt: "2026-06-01T09:01:00.000Z", ...common });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "F",
    description: "Feature.",
    requirementDescription: "R1",
    acceptanceCriterionTexts: ["A1", "A2", "A3"],
    occurredAt: "2026-06-01T09:02:00.000Z",
    ...common,
  });
  await createRequirementWithCriteria({ featureId: "FEAT-001", description: "R2", acceptanceCriterionTexts: ["A4"], occurredAt: "2026-06-01T09:03:00.000Z", ...common });
  for (const [ac, description] of [["AC-001", "S1"], ["AC-001", "S2"], ["AC-002", "S3"], ["AC-004", "S4"]]) {
    await createTest({ acceptanceCriterionId: ac, description, occurredAt: "2026-06-01T09:04:00.000Z", ...common });
  }

  const validation = await validateEvents(eventsRoot);
  expect(validation.errors).toEqual([]);
  return { root, eventsRoot, modelRoot, testEventsDir, validation, state: replayEvents(validation.events) };
}

type Line = Record<string, unknown>;

/** Writes one run file. Each entry is [TEST id, outcome]; "started" writes only test_started. */
function writeRun(
  testEventsDir: string,
  runId: string,
  startAt: string,
  entries: Array<[string, "passed" | "failed" | "skipped" | "started", Partial<Line>?]>,
  options: { commit?: string; finished?: boolean; branch?: string; dirty?: boolean; fileName?: string; platform?: string } = {},
): string {
  let sequence = 0;
  let time = Date.parse(startAt);
  const line = (body: Line) => JSON.stringify({ schema_version: 1, run_id: runId, sequence: ++sequence, occurred_at: new Date((time += 1000)).toISOString(), ...body });
  const platform = options.platform ? { platform: { os: options.platform, arch: "x64", runtime: "node", runtime_version: "24.0.0" } } : {};
  const lines = [line({ type: "run_started", commit: options.commit ?? COMMIT_A, branch: options.branch ?? "main", dirty: options.dirty ?? false, source: "local", ...platform })];
  for (const [testId, outcome, extra] of entries) {
    lines.push(line({ type: "test_started", test_id: testId }));
    if (outcome !== "started") {
      lines.push(line({ type: "test_finished", test_id: testId, status: outcome, duration_ms: 10, ...(outcome === "failed" ? { message: `${testId} failed` } : {}), ...extra }));
    }
  }
  if (options.finished !== false) {
    lines.push(line({ type: "run_finished" }));
  }
  const file = path.join(testEventsDir, options.fileName ?? `${runId}.jsonl`);
  writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

/** A node's status on its one platform: all_passed, some_passed or none_passed, or no_tests. */
const statusOf = (results: OnePlatform, id: string) => results.testStatuses.get(id)?.status;

/** Re-reads the event store after commands have changed it. */
async function refreshedStore(store: Awaited<ReturnType<typeof modelStore>>) {
  const validation = await validateEvents(store.eventsRoot);
  expect(validation.errors).toEqual([]);
  return { ...store, validation, state: replayEvents(validation.events) };
}

/** The projection with every platform, as the review UI receives it. */
async function projectAll(store: Awaited<ReturnType<typeof modelStore>>, extra: Partial<ProjectTestResultsOptions> = {}): Promise<TestResultsProjection> {
  return projectTestResults({
    read: await readTestEvents(store.testEventsDir),
    state: store.state,
    productEvents: store.validation.events,
    repoRoot: store.root,
    ...extra,
  });
}

/**
 * The roll-up rules apply on each platform separately. These tests check them
 * on one declared platform, linux, on which results from runs that recorded no
 * platform count, so every node has exactly one result.
 */
async function project(store: Awaited<ReturnType<typeof modelStore>>, extra: Partial<ProjectTestResultsOptions> = {}) {
  return onePlatform(await projectAll(store, { platforms: ["linux"], ...extra }));
}

type OnePlatform = ReturnType<typeof onePlatform>;

function onePlatform(results: TestResultsProjection) {
  const single = (status: NodeTestStatus) => {
    if (status.coverage === "no_tests") {
      return { coverage: status.coverage, status: "no_tests" as const };
    }
    expect(status.platforms).toHaveLength(1);
    const { platform: _platform, ...counts } = status.platforms[0];
    return { coverage: status.coverage, ...counts };
  };
  return {
    ...results,
    raw: results,
    tests: new Map([...results.tests].map(([id, entries]) => [id, entries[0]])),
    orphans: new Map([...results.orphans].map(([id, entries]) => [id, entries[0]])),
    testStatuses: new Map([...results.testStatuses].map(([id, status]) => [id, single(status)])),
  };
}

describe("test results projection", () => {
  it("keeps each test's last result with its run details, and its last pass separately [TEST-089]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]], { commit: COMMIT_A });
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-001", "failed"]], { commit: COMMIT_B, branch: "feature/x", dirty: true });

    const test = (await project(store)).tests.get("TEST-001");
    expect(test?.lastResult).toEqual({
      status: "failed",
      finishedAt: "2026-06-03T09:00:03.000Z",
      runId: "run-2",
      commit: COMMIT_B,
      branch: "feature/x",
      dirty: true,
      source: "local",
      durationMs: 10,
      message: "TEST-001 failed",
      flaky: false,
      platform: null,
      framework: null,
      importedFrom: null,
    });
    expect(test?.lastPassed).toMatchObject({ status: "passed", runId: "run-1", commit: COMMIT_A, finishedAt: "2026-06-02T09:00:03.000Z" });
    expect(test?.failingSince).toBe("2026-06-03T09:00:03.000Z");
  });

  it("changes only the tests a partial run reported [TEST-090]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-003", "passed"]]);
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-001", "failed"]]);

    const results = await project(store);
    expect(results.tests.get("TEST-001")?.lastResult).toMatchObject({ status: "failed", runId: "run-2" });
    expect(results.tests.get("TEST-003")?.lastResult).toMatchObject({ status: "passed", runId: "run-1" });
  });

  it("takes the result that comes later in event order as the last result [TEST-091]", async () => {
    const store = await modelStore();
    // File names sort opposite to the times inside them.
    writeRun(store.testEventsDir, "run-late", "2026-06-03T09:00:00Z", [["TEST-001", "passed"]], { fileName: "a.jsonl" });
    writeRun(store.testEventsDir, "run-early", "2026-06-02T09:00:00Z", [["TEST-001", "failed"]], { fileName: "b.jsonl" });

    expect((await project(store)).tests.get("TEST-001")?.lastResult).toMatchObject({ status: "passed", runId: "run-late" });
  });

  it("keeps an earlier pass or failure as the last result when a later run skips the test [TEST-092]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-003", "failed"]]);
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-001", "skipped"], ["TEST-003", "skipped"]]);
    writeRun(store.testEventsDir, "run-3", "2026-06-04T09:00:00Z", [["TEST-001", "skipped"]]);

    const results = await project(store);
    expect(results.tests.get("TEST-001")).toMatchObject({ lastResult: { status: "passed", runId: "run-1" }, skippedSince: "2026-06-03T09:00:03.000Z" });
    expect(results.tests.get("TEST-003")).toMatchObject({ lastResult: { status: "failed", runId: "run-1" }, skippedSince: "2026-06-03T09:00:05.000Z" });
    // A skipped test does not count as passed.
    expect(results.testStatuses.get("TEST-001")).toMatchObject({ status: "none_passed", skipped: 1 });
    expect(results.testStatuses.get("TEST-003")).toMatchObject({ status: "none_passed", skipped: 1 });

    writeRun(store.testEventsDir, "run-4", "2026-06-05T09:00:00Z", [["TEST-001", "passed"]]);
    const after = await project(store);
    expect(after.tests.get("TEST-001")).toMatchObject({ lastResult: { runId: "run-4" }, skippedSince: null });
    expect(after.testStatuses.get("TEST-001")).toMatchObject({ status: "all_passed", passed: 1 });
  });

  it("collapses several results for one TEST id in one run into one outcome [TEST-093]", async () => {
    const store = await modelStore();
    // Parameterised cases: one failure fails the run for that TEST id; all skipped is skipped; otherwise passed.
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [
      ["TEST-001", "passed"], ["TEST-001", "failed"], ["TEST-001", "passed"],
      ["TEST-002", "skipped"], ["TEST-002", "skipped"],
      ["TEST-003", "passed"], ["TEST-003", "skipped"],
    ]);

    const results = await project(store);
    expect(results.tests.get("TEST-001")?.lastResult).toMatchObject({ status: "failed", durationMs: 30, message: "TEST-001 failed" });
    expect(results.tests.get("TEST-002")).toMatchObject({ lastResult: null, skippedSince: expect.any(String) });
    expect(results.tests.get("TEST-003")?.lastResult).toMatchObject({ status: "passed" });
  });

  it("flags a pass that needed a retry as flaky [TEST-094]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed", { flaky: true }], ["TEST-002", "passed"]]);

    const results = await project(store);
    expect(results.tests.get("TEST-001")?.lastResult).toMatchObject({ status: "passed", flaky: true });
    expect(results.tests.get("TEST-002")?.lastResult).toMatchObject({ status: "passed", flaky: false });
  });

  it("counts an event read twice only once [TEST-095]", async () => {
    const store = await modelStore();
    const file = writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]]);
    // The same run appears again, as it would in a compacted file next to its original.
    copyFileSync(file, path.join(store.testEventsDir, "compacted.jsonl"));

    const results = await project(store);
    expect(results.runCount).toBe(1);
    expect(results.tests.get("TEST-001")?.lastResult).toMatchObject({ status: "passed", durationMs: 10 });
  });

  it("lists results for TEST ids that are not in the product model as orphans [TEST-096]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-999", "failed"]]);

    const results = await project(store);
    expect([...results.orphans.keys()]).toEqual(["TEST-999"]);
    expect(results.orphans.get("TEST-999")?.lastResult).toMatchObject({ status: "failed" });
    expect(results.tests.has("TEST-999")).toBe(false);
  });

  it("builds results from the test-events folder alone and writes nothing to product-events or product-model [TEST-097]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-003", "failed"]]);
    const snapshot = async () => Promise.all(
      [store.eventsRoot, store.modelRoot, store.testEventsDir].map(async (directory) => {
        const files = await listFilesRecursive(directory);
        return Promise.all(files.map(async (file) => `${file}:${await readFile(file, "utf8")}`));
      }),
    );
    const before = await snapshot();

    const results = await project(store);
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const cli = spawnSync(
      process.execPath,
      ["--import", "tsx", "product-tools/src/cli/test-results.ts", "--events-root", store.eventsRoot, "--test-events-dir", store.testEventsDir],
      { cwd: repoRoot, encoding: "utf8" },
    );

    expect(results.tests.get("TEST-003")?.lastResult?.status).toBe("failed");
    expect(cli.status, cli.stderr).toBe(0);
    expect(cli.stdout).toContain("1 of 4 passed; 1 failed");
    expect(await snapshot()).toEqual(before);
  });

  it("takes each test's last result and last pass only from the run files that remain after some are deleted [TEST-121]", async () => {
    const store = await modelStore();
    const first = writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-003", "passed"]]);
    const second = writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-001", "failed"]]);
    writeRun(store.testEventsDir, "run-3", "2026-06-04T09:00:00Z", [["TEST-003", "passed"]]);
    expect((await project(store)).tests.get("TEST-001")).toMatchObject({ lastResult: { status: "failed", runId: "run-2" }, lastPassed: { runId: "run-1" } });

    rmSync(second);
    let results = await project(store);
    expect(results.runCount).toBe(2);
    expect(results.tests.get("TEST-001")).toMatchObject({ lastResult: { status: "passed", runId: "run-1" }, lastPassed: { runId: "run-1" }, failingSince: null });

    rmSync(first);
    results = await project(store);
    expect(results.tests.get("TEST-001")).toMatchObject({ lastResult: null, lastPassed: null });
    expect(results.tests.get("TEST-003")?.lastResult).toMatchObject({ runId: "run-3" });
    expect(results.problems).toEqual([]);
  });

  it("records a test that started but never finished in a finished run as incomplete [TEST-098]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]]);
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-001", "started"]], { finished: true });

    const test = (await project(store)).tests.get("TEST-001");
    expect(test?.lastResult).toMatchObject({ status: "incomplete", runId: "run-2" });
    expect(test?.lastPassed).toMatchObject({ runId: "run-1" });
  });

  it("treats unfinished tests in an unfinished run as running until its file has been quiet for 30 minutes [TEST-099]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]]);
    const file = writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-001", "started"]], { finished: false });
    const modified = new Date("2026-06-03T09:00:05Z");
    utimesSync(file, modified, modified);

    const soon = (await project(store, { now: new Date(modified.getTime() + 60_000) })).tests.get("TEST-001");
    expect(soon).toMatchObject({ lastResult: { status: "passed", runId: "run-1" }, running: { runId: "run-2" } });

    const later = (await project(store, { now: new Date(modified.getTime() + 30 * 60_000) })).tests.get("TEST-001");
    expect(later).toMatchObject({ lastResult: { status: "incomplete", runId: "run-2" }, running: null });
  });

  it("counts each node's tests and their passes, giving all passed, some passed or none passed [TEST-100]", async () => {
    const store = await modelStore();
    // REQ-001: AC-001 (TEST-001, TEST-002), AC-002 (TEST-003), AC-003 (no tests). REQ-002: AC-004 (TEST-004).
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-003", "passed"], ["TEST-004", "failed"]]);
    let results = await project(store);
    expect(results.testStatuses.get("TEST-001")).toMatchObject({ status: "all_passed", total: 1, passed: 1 });
    expect(results.testStatuses.get("TEST-002")).toMatchObject({ status: "none_passed", total: 1, neverRun: 1 });
    expect(results.testStatuses.get("AC-001")).toMatchObject({ status: "some_passed", total: 2, passed: 1, neverRun: 1 });
    expect(statusOf(results, "AC-002")).toBe("all_passed");
    expect(results.testStatuses.get("AC-004")).toMatchObject({ status: "none_passed", failed: 1 });
    expect(results.testStatuses.get("REQ-001")).toMatchObject({ status: "some_passed", total: 3, passed: 2 });
    expect(statusOf(results, "REQ-002")).toBe("none_passed");
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(results.testStatuses.get(id), id).toMatchObject({ status: "some_passed", total: 4, passed: 2, failed: 1, neverRun: 1 });
    }

    // An incomplete run is not a pass.
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-004", "started"]]);
    results = await project(store);
    expect(results.testStatuses.get("AC-004")).toMatchObject({ status: "none_passed", incomplete: 1 });

    writeRun(store.testEventsDir, "run-3", "2026-06-04T09:00:00Z", [["TEST-002", "passed"], ["TEST-004", "passed"]]);
    results = await project(store);
    expect(statusOf(results, "AC-001")).toBe("all_passed");
    expect(statusOf(results, "REQ-002")).toBe("all_passed");
    expect(results.testStatuses.get("FEAT-001")).toMatchObject({ status: "all_passed", total: 4, passed: 4 });
  });

  it("gives a node with no tests beneath it the status No tests [TEST-101]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]]);

    const results = await project(store);
    expect(results.raw.testStatuses.get("AC-003")).toEqual({ coverage: "no_tests", neverRun: false, platforms: [] });
    expect(results.testStatuses.get("AC-002")).toMatchObject({ status: "none_passed", neverRun: 1 });
  });

  it("labels a stale result in the test's details, counts it by its outcome and carries no label up the tree [TEST-102]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-002", "passed"], ["TEST-003", "passed"]], { commit: COMMIT_A });
    // At COMMIT_A, every event file existed except the one that last set AC-001's text.
    const ac001Event = store.validation.events
      .filter(({ event }) => event.type === "AcceptanceCriterionAdded" && event.payload.acceptance_criterion_id === "AC-001")
      .map(({ path: file }) => path.relative(store.root, file).replaceAll("\\", "/"))[0];
    const git: GitFacts = {
      headCommit: () => COMMIT_B,
      hasFileAtCommit: (commit, file) => (commit === COMMIT_A ? file !== ac001Event : null),
      commitsBetween: () => 1,
    };

    const results = await project(store, { git });
    expect(results.tests.get("TEST-001")?.stale).toBe(true);
    expect(results.tests.get("TEST-003")?.stale).toBe(false);
    expect(statusOf(results, "TEST-001")).toBe("all_passed");
    expect(statusOf(results, "AC-001")).toBe("all_passed");
    for (const id of ["TEST-001", "AC-001", "REQ-001", "FEAT-001", "CAP-001", "PROD-001"]) {
      const status = results.raw.testStatuses.get(id)!;
      expect(Object.keys(status), id).toEqual(["coverage", "neverRun", "platforms"]);
      expect(Object.keys(status.platforms[0]), id).not.toContain("stale");
    }
  });

  it("detects stale results from a real Git history when an acceptance criterion is changed in a later commit [TEST-103]", async () => {
    const store = await modelStore();
    const git = (...args: string[]) => {
      const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: store.root, encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
      return result.stdout.trim();
    };
    git("init", "--quiet", "--initial-branch=main");
    git("add", "product-events");
    git("commit", "--quiet", "-m", "model");
    const resultCommit = git("rev-parse", "HEAD");
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-002", "passed"], ["TEST-003", "passed"]], { commit: resultCommit });

    // AC-001's text changes in the next commit, after the tests ran, in another clone: its invalidation stays there.
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "A1 changed", occurredAt: "2026-06-03T09:00:00.000Z", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot, testEventsDir: path.join(store.root, "other-clone-test-events") });
    git("add", "product-events");
    git("commit", "--quiet", "-m", "change AC-001");

    const validation = await validateEvents(store.eventsRoot);
    const facts = createGitFacts(store.root);
    const results = onePlatform(projectTestResults({
      read: await readTestEvents(store.testEventsDir),
      state: replayEvents(validation.events),
      productEvents: validation.events,
      repoRoot: store.root,
      git: facts,
      platforms: ["linux"],
    }));

    expect(facts.commitsBetween(resultCommit, facts.headCommit() ?? "")).toBe(1);
    expect(results.tests.get("TEST-001")?.stale).toBe(true);
    expect(results.tests.get("TEST-003")?.stale).toBe(false);
    // Still counted by its outcome.
    expect(statusOf(results, "AC-001")).toBe("all_passed");

    // The review server asks the same questions up front, in a few commands; the answers are the same.
    const acPaths = validation.events.map(({ path: file }) => path.relative(store.root, file).replaceAll("\\", "/"));
    const loaded = await loadGitFacts(store.root, { commits: [resultCommit, "f".repeat(40)], paths: acPaths });
    expect(loaded.headCommit()).toBe(facts.headCommit());
    expect(loaded.branch()).toBe("main");
    expect(loaded.commitsBetween(resultCommit, facts.headCommit() ?? "")).toBe(1);
    expect(loaded.commitsBetween("f".repeat(40), facts.headCommit() ?? "")).toBeNull();
    for (const file of acPaths) {
      expect(loaded.hasFileAtCommit(resultCommit, file), file).toBe(facts.hasFileAtCommit(resultCommit, file));
    }
    expect(loaded.hasFileAtCommit("f".repeat(40), acPaths[0])).toBeNull();
  });

  it("counts a flaky pass as passed, a skip as not passed and a running test by its previous outcome, carrying no labels up [TEST-104]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed", { flaky: true }], ["TEST-002", "passed"], ["TEST-003", "passed"], ["TEST-004", "passed"]]);
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-003", "skipped"]]);
    const unfinished = writeRun(store.testEventsDir, "run-3", "2026-06-04T09:00:00Z", [["TEST-004", "started"]], { finished: false });
    const modified = new Date("2026-06-04T09:00:05Z");
    utimesSync(unfinished, modified, modified);

    const results = await project(store, { now: new Date(modified.getTime() + 60_000) });
    expect(results.testStatuses.get("AC-001")).toMatchObject({ status: "all_passed", passed: 2 });
    expect(results.testStatuses.get("AC-002")).toMatchObject({ status: "none_passed", skipped: 1 });
    expect(results.tests.get("TEST-004")?.running).not.toBeNull();
    expect(results.testStatuses.get("AC-004")).toMatchObject({ status: "all_passed", passed: 1 });
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(results.testStatuses.get(id), id).toMatchObject({ status: "some_passed", total: 4, passed: 3, skipped: 1 });
      expect(Object.keys(results.raw.testStatuses.get(id)!.platforms[0]), id).not.toContain("flaky");
    }
  });

  it("counts the tests beneath requirements, features, capabilities and the product, and their passes, on each platform [TEST-105]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-002", "passed"], ["TEST-003", "failed"]]);

    const results = await project(store);
    const counts = (id: string) => {
      const { total, passed, failed, incomplete, skipped, neverRun } = results.raw.testStatuses.get(id)!.platforms[0];
      return { total, passed, failed, incomplete, skipped, neverRun };
    };
    expect(counts("REQ-001")).toEqual({ total: 3, passed: 2, failed: 1, incomplete: 0, skipped: 0, neverRun: 0 });
    expect(counts("REQ-002")).toEqual({ total: 1, passed: 0, failed: 0, incomplete: 0, skipped: 0, neverRun: 1 });
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(counts(id), id).toEqual({ total: 4, passed: 2, failed: 1, incomplete: 0, skipped: 0, neverRun: 1 });
    }
  });

  it("leaves deprecated features out of the test status of the capability and product above them [TEST-131]", async () => {
    const store = await modelStore();
    const common = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
    await createFeatureWithRequirement({ capabilityId: "CAP-001", name: "Old", description: "Old feature.", requirementDescription: "R3", acceptanceCriterionTexts: ["A5"], occurredAt: "2026-06-01T09:05:00.000Z", ...common });
    await createTest({ acceptanceCriterionId: "AC-005", description: "S5", occurredAt: "2026-06-01T09:06:00.000Z", ...common });
    const all = ["TEST-001", "TEST-002", "TEST-003", "TEST-004"].map((id): [string, "passed"] => [id, "passed"]);
    // Give AC-003 a test too, so FEAT-001 can pass.
    await createTest({ acceptanceCriterionId: "AC-003", description: "S6", occurredAt: "2026-06-01T09:07:00.000Z", ...common });
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [...all, ["TEST-006", "passed"], ["TEST-005", "failed"]]);

    let current = await refreshedStore(store);
    let results = await project(current);
    expect(statusOf(results, "FEAT-002")).toBe("none_passed");
    expect(statusOf(results, "CAP-001")).toBe("some_passed");

    await deprecateFeature({ featureId: "FEAT-002", reason: "Replaced.", occurredAt: "2026-06-01T09:08:00.000Z", ...common });
    current = await refreshedStore(store);
    results = await project(current);
    expect(statusOf(results, "FEAT-002")).toBe("none_passed");
    expect(results.testStatuses.get("CAP-001")).toMatchObject({ status: "all_passed", total: 5, passed: 5 });
    expect(statusOf(results, "PROD-001")).toBe("all_passed");
  });

  it("marks nodes with some tests but an untested acceptance criterion Partial coverage, whatever their results [TEST-136] [TEST-137]", async () => {
    const store = await modelStore();
    const common = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
    // REQ-003 under FEAT-001 has no tests at all; FEAT-002 has no tests anywhere.
    await createRequirementWithCriteria({ featureId: "FEAT-001", description: "R3", acceptanceCriterionTexts: ["A5"], occurredAt: "2026-06-01T09:05:00.000Z", ...common });
    await createFeatureWithRequirement({ capabilityId: "CAP-001", name: "Untested", description: "No tests yet.", requirementDescription: "R4", acceptanceCriterionTexts: ["A6"], occurredAt: "2026-06-01T09:06:00.000Z", ...common });
    await createTest({ acceptanceCriterionId: "AC-003", description: "S5", occurredAt: "2026-06-01T09:07:00.000Z", ...common });
    const current = await refreshedStore(store);
    writeRun(current.testEventsDir, "run-1", "2026-06-02T09:00:00Z", ["TEST-001", "TEST-002", "TEST-003", "TEST-004", "TEST-005"].map((id) => [id, "passed"]));

    let results = await project(current);
    expect(statusOf(results, "REQ-003")).toBe("no_tests");
    expect(statusOf(results, "FEAT-002")).toBe("no_tests");
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(results.testStatuses.get(id), id).toMatchObject({ coverage: "partial_coverage", status: "all_passed" });
    }

    writeRun(current.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-004", "failed"]]);
    results = await project(current);
    expect(results.testStatuses.get("FEAT-001")).toMatchObject({ coverage: "partial_coverage", status: "some_passed" });
    expect(results.testStatuses.get("CAP-001")).toMatchObject({ coverage: "partial_coverage", status: "some_passed" });
  });

  it("never gives an acceptance criterion Partial coverage [TEST-138]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]]);

    const results = await project(store);
    // AC-001 has one passed and one never-run test; AC-003 has none.
    expect(results.testStatuses.get("AC-001")).toMatchObject({ coverage: "covered", status: "some_passed" });
    expect(statusOf(results, "AC-003")).toBe("no_tests");
    for (const id of ["AC-001", "AC-002", "AC-003", "AC-004"]) {
      expect(results.testStatuses.get(id)?.coverage, id).not.toBe("partial_coverage");
    }
  });

  describe("implemented features in npm run test-results", () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const allTests = ["TEST-001", "TEST-002", "TEST-003", "TEST-004", "TEST-005"];

    /** Gives AC-003 a test, so every acceptance criterion of FEAT-001 has one, and records FEAT-001 with a status. */
    async function fullyTestedFeature(status: "implemented" | "evolving") {
      const store = await modelStore();
      await createTest({ acceptanceCriterionId: "AC-003", description: "S5", occurredAt: "2026-06-01T09:05:00.000Z", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
      await setFeatureStatus({ featureId: "FEAT-001", status, occurredAt: "2026-06-01T09:06:00.000Z", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
      return refreshedStore(store);
    }

    function testResultsCli(store: { eventsRoot: string; testEventsDir: string }): string {
      const cli = spawnSync(
        process.execPath,
        ["--import", "tsx", "product-tools/src/cli/test-results.ts", "--events-root", store.eventsRoot, "--test-events-dir", store.testEventsDir],
        { cwd: repoRoot, encoding: "utf8" },
      );
      expect(cli.status, cli.stderr).toBe(0);
      return cli.stdout;
    }

    it("counts implemented features by test status [TEST-124]", async () => {
      const store = await fullyTestedFeature("implemented");
      const common = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
      await createFeatureWithRequirement({ capabilityId: "CAP-001", name: "Second", description: "Second.", requirementDescription: "R3", acceptanceCriterionTexts: ["A5"], occurredAt: "2026-06-01T09:07:00.000Z", ...common });
      await createTest({ acceptanceCriterionId: "AC-005", description: "S6", occurredAt: "2026-06-01T09:08:00.000Z", ...common });
      await setFeatureStatus({ featureId: "FEAT-002", status: "implemented", occurredAt: "2026-06-01T09:09:00.000Z", ...common });
      writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [...allTests.map((id): [string, "passed"] => [id, "passed"]), ["TEST-006", "failed"]]);

      expect(testResultsCli(store)).toContain("- implemented features: 1 all passed, 0 some passed, 1 none passed, 0 with no tests");
    });

    it("leaves features not recorded as implemented out of the implemented feature counts [TEST-125]", async () => {
      const store = await fullyTestedFeature("evolving");
      writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", allTests.map((id) => [id, "passed"]));

      expect((await project(store)).testStatuses.get("FEAT-001")?.status).toBe("all_passed");
      expect(testResultsCli(store)).toContain("- implemented features: 0 all passed, 0 some passed, 0 none passed, 0 with no tests");
    });

    it("names, under each platform, the implemented features whose tests have not all passed there [TEST-126]", async () => {
      const store = await fullyTestedFeature("implemented");
      writeFileSync(path.join(store.root, "product-factory.config.json"), JSON.stringify({ testResults: { platforms: ["linux", "windows"] } }));
      writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [...allTests.filter((id) => id !== "TEST-004").map((id): [string, "passed"] => [id, "passed"]), ["TEST-004", "failed"]], { platform: "linux" });
      writeRun(store.testEventsDir, "run-windows", "2026-06-02T10:00:00Z", allTests.map((id) => [id, "passed"]), { platform: "windows" });

      const output = testResultsCli(store);
      // Slice at the platform sections themselves, not at the run lines that may name the platforms too.
      const linux = output.slice(output.indexOf("\nlinux:\n") + 1, output.indexOf("\nwindows:\n") + 1);
      const windows = output.slice(output.indexOf("\nwindows:\n"));
      expect(linux).toContain("- implemented but not all passed: FEAT-001 (4 of 5)");
      expect(windows).not.toContain("- implemented but not all passed");
    });

    it("lists implemented features whose test status is not Passed [TEST-127]", async () => {
      const store = await fullyTestedFeature("implemented");
      writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", allTests.map((id) => [id, "passed"]));
      expect(testResultsCli(store)).not.toContain("- implemented but");

      writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-004", "failed"]]);
      expect(testResultsCli(store)).toContain("- implemented but not all passed: FEAT-001");
    });
  });
});

describe("test results by platform", () => {
  const git = { commit: null, branch: "main", dirty: false };
  const resultsOn = (results: TestResultsProjection, testId: string) =>
    Object.fromEntries((results.tests.get(testId) ?? []).map((entry) => [entry.platform ?? "none", entry.lastResult?.status ?? "never_run"]));
  const statusesOn = (results: TestResultsProjection, id: string) =>
    Object.fromEntries((results.testStatuses.get(id)?.platforms ?? []).map((entry) => [entry.platform, entry.status]));

  it("records the operating system, architecture and runtime of each run [TEST-222]", async () => {
    const store = await modelStore();
    const cases: Array<[string, string]> = [["linux", "linux"], ["win32", "windows"], ["darwin", "macos"]];
    for (const [nodePlatform, expected] of cases) {
      const writer = TestRunWriter.start({ eventsDir: store.testEventsDir, git, source: "local", platform: currentPlatform(nodePlatform, "arm64", "24.1.0") });
      writer.finish();
      const started = JSON.parse((await readFile(writer.file, "utf8")).split("\n")[0]);
      expect(started.platform).toEqual({ os: expected, arch: "arm64", runtime: "node", runtime_version: "24.1.0" });
      expect(validateTestResultEvent(started)).toEqual([]);
    }

    // Without an explicit platform, the writer records the one it is running on.
    const writer = TestRunWriter.start({ eventsDir: store.testEventsDir, git, source: "local" });
    writer.finish();
    const started = JSON.parse((await readFile(writer.file, "utf8")).split("\n")[0]);
    expect(started.platform).toEqual({ os: operatingSystemName(process.platform), arch: process.arch, runtime: "node", runtime_version: process.versions.node });
  });

  it("counts results from runs without a platform on every declared platform, where newer results replace them [TEST-223]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-old", "2026-06-02T09:00:00Z", [["TEST-001", "failed"], ["TEST-003", "passed"]]);
    writeRun(store.testEventsDir, "run-new", "2026-06-03T09:00:00Z", [["TEST-001", "passed"]], { platform: "windows" });

    expect((await readTestEvents(store.testEventsDir)).problems).toEqual([]);
    const results = await projectAll(store, { platforms: ["linux", "windows"] });
    expect(resultsOn(results, "TEST-001")).toEqual({ linux: "failed", windows: "passed" });
    expect(results.tests.get("TEST-001")?.find((entry) => entry.platform === "windows")?.lastResult).toMatchObject({ runId: "run-new" });
    expect(resultsOn(results, "TEST-003")).toEqual({ linux: "passed", windows: "passed" });
  });

  it("gives results from runs without a platform to every declared platform alike [TEST-224]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-003", "failed"]]);

    const results = await projectAll(store, { platforms: ["linux", "macos"] });
    expect(resultsOn(results, "TEST-001")).toEqual({ linux: "passed", macos: "passed" });
    expect(resultsOn(results, "TEST-003")).toEqual({ linux: "failed", macos: "failed" });
    expect(resultsOn(results, "TEST-002")).toEqual({ linux: "never_run", macos: "never_run" });
  });

  it("keeps each declared platform's result apart, never combining them [TEST-225]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [["TEST-001", "failed"]], { platform: "linux" });
    writeRun(store.testEventsDir, "run-windows", "2026-06-03T09:00:00Z", [["TEST-001", "passed"]], { platform: "windows" });

    const results = await projectAll(store, { platforms: ["linux", "windows"] });
    expect(resultsOn(results, "TEST-001")).toEqual({ linux: "failed", windows: "passed" });
    expect(statusesOn(results, "TEST-001")).toEqual({ linux: "none_passed", windows: "all_passed" });
    // TEST-002, also under AC-001, has never run.
    expect(statusesOn(results, "AC-001")).toEqual({ linux: "none_passed", windows: "some_passed" });
    // A node's status is only ever per platform.
    expect(Object.keys(results.testStatuses.get("TEST-001")!)).toEqual(["coverage", "neverRun", "platforms"]);
  });

  it("shows a skip on one platform without affecting another platform's pass [TEST-226]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]], { platform: "linux" });
    writeRun(store.testEventsDir, "run-windows", "2026-06-03T09:00:00Z", [["TEST-001", "skipped"]], { platform: "windows" });

    const results = await projectAll(store, { platforms: ["linux", "windows"] });
    const [linux, windows] = results.testStatuses.get("TEST-001")!.platforms;
    expect(linux).toMatchObject({ platform: "linux", status: "all_passed", passed: 1 });
    expect(windows).toMatchObject({ platform: "windows", status: "none_passed", skipped: 1 });
    expect(results.tests.get("TEST-001")?.find((entry) => entry.platform === "windows")?.skippedSince).not.toBeNull();
  });

  it("makes a test never run on a declared platform it has no result from [TEST-229]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]], { platform: "linux" });
    writeRun(store.testEventsDir, "run-windows", "2026-06-03T09:00:00Z", [["TEST-001", "passed"]], { platform: "windows" });

    const results = await projectAll(store, { platforms: ["linux", "windows", "macos"] });
    expect(resultsOn(results, "TEST-001")).toEqual({ linux: "passed", windows: "passed", macos: "never_run" });
    expect(results.declaredPlatforms).toEqual(["linux", "windows", "macos"]);
  });

  it("ignores runs on platforms that are not declared, and the report says how many [TEST-230]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]], { platform: "linux" });
    writeRun(store.testEventsDir, "run-macos", "2026-06-03T09:00:00Z", [["TEST-001", "failed"], ["TEST-003", "failed"]], { platform: "macos" });

    const results = await projectAll(store, { platforms: ["linux", "windows"] });
    expect(results.ignoredRunCount).toBe(1);
    expect(resultsOn(results, "TEST-001")).toEqual({ linux: "passed", windows: "never_run" });
    expect(resultsOn(results, "TEST-003")).toEqual({ linux: "never_run", windows: "never_run" });

    writeFileSync(path.join(store.root, "product-factory.config.json"), JSON.stringify({ testResults: { platforms: ["linux", "windows"] } }));
    const report = spawnSync(
      process.execPath,
      ["--import", "tsx", path.join(import.meta.dirname, "..", "src", "cli", "test-results.ts"), "--events-root", store.eventsRoot, "--test-events-dir", store.testEventsDir],
      { cwd: path.resolve(import.meta.dirname, "..", ".."), encoding: "utf8" },
    );
    expect(report.status, report.stderr).toBe(0);
    expect(report.stdout).toContain("ignored 1 run(s) from platforms that are not declared");
  });

  it("without declared platforms, gives each node a result only for the platforms that ran its tests [TEST-231]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]], { platform: "linux" });
    writeRun(store.testEventsDir, "run-windows", "2026-06-03T09:00:00Z", [["TEST-003", "failed"]], { platform: "windows" });

    const results = await projectAll(store);
    expect(resultsOn(results, "TEST-001")).toEqual({ linux: "passed" });
    expect(resultsOn(results, "TEST-003")).toEqual({ windows: "failed" });
    expect(resultsOn(results, "TEST-002")).toEqual({ none: "never_run" });
    // Every test of the requirement counts on each platform that ran any of them.
    expect(statusesOn(results, "REQ-001")).toEqual({ linux: "some_passed", windows: "none_passed" });
    expect(results.testStatuses.get("REQ-001")?.platforms[0]).toMatchObject({ total: 3, passed: 1, neverRun: 2 });
    expect(results.testStatuses.get("TEST-002")).toEqual({ coverage: "covered", neverRun: true, platforms: [] });
    expect(results.recordedPlatforms).toEqual(["linux", "windows"]);

    // Runs that recorded no platform appear as an unrecorded platform.
    writeRun(store.testEventsDir, "run-old", "2026-06-04T09:00:00Z", [["TEST-004", "passed"]]);
    expect(resultsOn(await projectAll(store), "TEST-004")).toEqual({ [UNRECORDED_PLATFORM]: "passed" });
  });

  it("rolls each platform up the tree separately [TEST-232]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [["TEST-001", "failed"], ["TEST-002", "passed"], ["TEST-003", "passed"], ["TEST-004", "passed"]], { platform: "linux" });
    writeRun(store.testEventsDir, "run-windows", "2026-06-03T09:00:00Z", [["TEST-001", "passed"], ["TEST-002", "passed"], ["TEST-003", "passed"], ["TEST-004", "passed"]], { platform: "windows" });

    const results = await projectAll(store, { platforms: ["linux", "windows"] });
    for (const id of ["AC-001", "REQ-001", "FEAT-001", "CAP-001", "PROD-001"]) {
      expect(statusesOn(results, id).linux, id).not.toBe("all_passed");
      expect(statusesOn(results, id).windows, id).toBe("all_passed");
    }
    // Coverage is shown once, apart from the platforms: AC-003 has no tests.
    expect(results.testStatuses.get("PROD-001")?.coverage).toBe("partial_coverage");
  });

  describe("tests excluded from a platform", () => {
    /** The model with TEST-ids excluded from windows. */
    async function storeExcluding(testIds: string[]) {
      const store = await modelStore();
      for (const [index, testId] of testIds.entries()) {
        await changeTest({ testId, excludedPlatforms: ["windows"], occurredAt: `2026-06-01T09:1${index}:00.000Z`, eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
      }
      return refreshedStore(store);
    }
    const countsOn = (results: TestResultsProjection, id: string, platform: string) =>
      results.testStatuses.get(id)?.platforms.find((entry) => entry.platform === platform);

    it("leaves a test out of every count on a platform it is excluded from [TEST-251]", async () => {
      const store = await storeExcluding(["TEST-004"]);
      const all = ["TEST-001", "TEST-002", "TEST-003"].map((id): [string, "passed"] => [id, "passed"]);
      writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [...all, ["TEST-004", "passed"]], { platform: "linux" });
      writeRun(store.testEventsDir, "run-windows", "2026-06-02T10:00:00Z", [...all, ["TEST-004", "skipped"]], { platform: "windows" });
      writeRun(store.testEventsDir, "run-macos", "2026-06-02T11:00:00Z", [...all, ["TEST-004", "passed"]], { platform: "macos" });

      const results = await projectAll(store, { platforms: ["linux", "windows", "macos"] });
      expect(countsOn(results, "FEAT-001", "windows")).toMatchObject({ status: "all_passed", total: 3, passed: 3, skipped: 0, notApplicable: 1 });
      expect(countsOn(results, "FEAT-001", "linux")).toMatchObject({ status: "all_passed", total: 4, passed: 4, notApplicable: 0 });
      expect(countsOn(results, "FEAT-001", "macos")).toMatchObject({ status: "all_passed", total: 4, passed: 4 });
    });

    it("ignores results a test reports on a platform it is excluded from [TEST-252]", async () => {
      const store = await storeExcluding(["TEST-001"]);
      writeRun(store.testEventsDir, "run-windows", "2026-06-02T09:00:00Z", [["TEST-001", "failed"], ["TEST-002", "passed"]], { platform: "windows" });

      const results = await projectAll(store, { platforms: ["linux", "windows"] });
      const windows = results.tests.get("TEST-001")?.find((entry) => entry.platform === "windows");
      expect(windows).toMatchObject({ excluded: true, lastResult: null, skippedSince: null });
      expect(countsOn(results, "TEST-001", "windows")).toMatchObject({ status: "not_applicable", total: 0, failed: 0, notApplicable: 1 });
      expect(countsOn(results, "AC-001", "windows")).toMatchObject({ status: "all_passed", total: 1, passed: 1, failed: 0, notApplicable: 1 });
    });

    it("makes a node not applicable on a platform none of its tests applies to [TEST-253]", async () => {
      // AC-001 has TEST-001 and TEST-002.
      const store = await storeExcluding(["TEST-001", "TEST-002"]);
      writeRun(store.testEventsDir, "run-windows", "2026-06-02T09:00:00Z", [["TEST-003", "passed"], ["TEST-004", "passed"]], { platform: "windows" });

      const results = await projectAll(store, { platforms: ["windows"] });
      expect(countsOn(results, "AC-001", "windows")).toMatchObject({ status: "not_applicable", total: 0, notApplicable: 2 });
      expect(countsOn(results, "REQ-001", "windows")).toMatchObject({ status: "all_passed", total: 1, passed: 1, notApplicable: 2 });
      expect(countsOn(results, "FEAT-001", "windows")).toMatchObject({ status: "all_passed", total: 2, passed: 2 });
    });
  });
});
