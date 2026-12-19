import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createRequirement } from "../src/commands/createRequirement.js";
import { createTest } from "../src/commands/createTest.js";
import { deprecateFeature } from "../src/commands/deprecateFeature.js";
import { setFeatureStatus } from "../src/commands/setFeatureStatus.js";
import { replayEvents } from "../src/projection/replay.js";
import { createGitFacts, type GitFacts } from "../src/testResults/gitFacts.js";
import { currentPlatform, operatingSystemName, validateTestResultEvent } from "../src/testResults/events.js";
import { projectTestResults, UNRECORDED_PLATFORM, type NodeTestStatus, type ProjectTestResultsOptions, type TestResultsProjection } from "../src/testResults/projectResults.js";
import { TestRunWriter } from "../src/testResults/writer.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { listFilesRecursive } from "../src/util/fs.js";
import { validateEvents } from "../src/validation/validateEvents.js";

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
  await createFeature({
    capabilityId: "CAP-001",
    name: "F",
    description: "Feature.",
    requirementDescription: "R1",
    acceptanceCriterionTexts: ["A1", "A2", "A3"],
    occurredAt: "2026-06-01T09:02:00.000Z",
    ...common,
  });
  await createRequirement({ featureId: "FEAT-001", description: "R2", acceptanceCriterionTexts: ["A4"], occurredAt: "2026-06-01T09:03:00.000Z", ...common });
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
      return { status: "no_tests" as const, stale: false, flaky: false, skipped: false, running: false };
    }
    expect(status.platforms).toHaveLength(1);
    const { platform: _platform, result: _result, ...rest } = status.platforms[0];
    return rest;
  };
  return {
    ...results,
    tests: new Map([...results.tests].map(([id, entries]) => [id, entries[0]])),
    orphans: new Map([...results.orphans].map(([id, entries]) => [id, entries[0]])),
    testStatuses: new Map([...results.testStatuses].map(([id, status]) => [id, single(status)])),
    testStatusCounts: new Map([...results.testStatusCounts].map(([id, entries]) => [id, entries[0].counts])),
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

    writeRun(store.testEventsDir, "run-4", "2026-06-05T09:00:00Z", [["TEST-001", "passed"]]);
    expect((await project(store)).tests.get("TEST-001")).toMatchObject({ lastResult: { runId: "run-4" }, skippedSince: null });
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
    expect(cli.stdout).toContain("1 passed, 1 failed");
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

  it("gives each node the worst test status beneath it: Failed, then Incomplete, then Partial coverage, then Never run, then Passed [TEST-100]", async () => {
    const store = await modelStore();
    // REQ-001: AC-001 (TEST-001, TEST-002), AC-002 (TEST-003), AC-003 (no tests). REQ-002: AC-004 (TEST-004).
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-003", "passed"], ["TEST-004", "failed"]]);
    let results = await project(store);
    expect(statusOf(results, "TEST-001")).toBe("passed");
    expect(statusOf(results, "TEST-002")).toBe("never_run");
    expect(statusOf(results, "AC-001")).toBe("never_run");
    expect(statusOf(results, "AC-002")).toBe("passed");
    expect(statusOf(results, "AC-004")).toBe("failed");
    // AC-003 has no tests, so REQ-001 is Partial coverage, which ranks above Never run (AC-001).
    expect(statusOf(results, "REQ-001")).toBe("partial_coverage");
    expect(statusOf(results, "REQ-002")).toBe("failed");
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(statusOf(results, id), id).toBe("failed");
    }

    // Incomplete ranks above Partial coverage but below Failed.
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-004", "started"]]);
    results = await project(store);
    expect(statusOf(results, "AC-004")).toBe("incomplete");
    expect(statusOf(results, "FEAT-001")).toBe("incomplete");

    writeRun(store.testEventsDir, "run-3", "2026-06-04T09:00:00Z", [["TEST-002", "passed"], ["TEST-004", "passed"]]);
    results = await project(store);
    expect(statusOf(results, "AC-001")).toBe("passed");
    expect(statusOf(results, "REQ-002")).toBe("passed");
    expect(statusOf(results, "FEAT-001")).toBe("partial_coverage");
  });

  it("gives a node with no tests beneath it the status No tests [TEST-101]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]]);

    const results = await project(store);
    expect(results.testStatuses.get("AC-003")).toEqual({ status: "no_tests", stale: false, flaky: false, skipped: false, running: false });
    expect(statusOf(results, "AC-002")).toBe("never_run");
  });

  it("keeps a stale result's status, labels it Stale and carries the label up the tree [TEST-102]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-002", "passed"], ["TEST-003", "passed"]], { commit: COMMIT_A });
    // At COMMIT_A, every event file existed except the one that last set AC-001's text.
    const ac001Event = store.validation.events
      .filter(({ event }) => event.type === "AcceptanceCriterionAdded" && event.payload.acceptance_criterion_id === "AC-001")
      .map(({ path: file }) => path.relative(store.root, file).replaceAll("\\", "/"))[0];
    const allEventFiles = store.validation.events.map(({ path: file }) => path.relative(store.root, file).replaceAll("\\", "/"));
    const git: GitFacts = {
      headCommit: () => COMMIT_B,
      filesAtCommit: (commit) => (commit === COMMIT_A ? new Set(allEventFiles.filter((file) => file !== ac001Event)) : null),
      commitsBetween: () => 1,
    };

    const results = await project(store, { git });
    expect(results.tests.get("TEST-001")?.stale).toBe(true);
    expect(results.tests.get("TEST-003")?.stale).toBe(false);
    expect(results.testStatuses.get("TEST-001")).toMatchObject({ status: "passed", stale: true });
    expect(results.testStatuses.get("TEST-003")).toMatchObject({ status: "passed", stale: false });
    expect(results.testStatuses.get("AC-001")).toMatchObject({ status: "passed", stale: true });
    expect(results.testStatuses.get("AC-002")).toMatchObject({ status: "passed", stale: false });
    for (const id of ["REQ-001", "FEAT-001", "CAP-001", "PROD-001"]) {
      expect(results.testStatuses.get(id)?.stale, id).toBe(true);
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

    // AC-001's text changes in the next commit, after the tests ran.
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "A1 changed", occurredAt: "2026-06-03T09:00:00.000Z", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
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
    expect(results.testStatuses.get("AC-001")).toMatchObject({ status: "passed", stale: true });
  });

  it("carries Flaky, Skipped and Running labels up from the tests beneath a node [TEST-104]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed", { flaky: true }], ["TEST-002", "passed"], ["TEST-003", "passed"], ["TEST-004", "passed"]]);
    writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-003", "skipped"]]);
    const unfinished = writeRun(store.testEventsDir, "run-3", "2026-06-04T09:00:00Z", [["TEST-004", "started"]], { finished: false });
    const modified = new Date("2026-06-04T09:00:05Z");
    utimesSync(unfinished, modified, modified);

    const results = await project(store, { now: new Date(modified.getTime() + 60_000) });
    expect(results.testStatuses.get("AC-001")).toMatchObject({ status: "passed", flaky: true, skipped: false, running: false });
    expect(results.testStatuses.get("AC-002")).toMatchObject({ status: "passed", flaky: false, skipped: true, running: false });
    expect(results.testStatuses.get("AC-004")).toMatchObject({ status: "passed", running: true });
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(results.testStatuses.get(id), id).toMatchObject({ flaky: true, skipped: true, running: true, stale: false });
    }
  });

  it("counts the acceptance criteria beneath requirements, features, capabilities and the product by test status [TEST-105]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"], ["TEST-002", "passed"], ["TEST-003", "failed"]]);

    const results = await project(store);
    expect(results.testStatusCounts.get("REQ-001")).toEqual({ passed: 1, failed: 1, incomplete: 0, never_run: 0, no_tests: 1 });
    expect(results.testStatusCounts.get("REQ-002")).toEqual({ passed: 0, failed: 0, incomplete: 0, never_run: 1, no_tests: 0 });
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(results.testStatusCounts.get(id), id).toEqual({ passed: 1, failed: 1, incomplete: 0, never_run: 1, no_tests: 1 });
    }
  });

  it("leaves deprecated features out of the test status of the capability and product above them [TEST-131]", async () => {
    const store = await modelStore();
    const common = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
    await createFeature({ capabilityId: "CAP-001", name: "Old", description: "Old feature.", requirementDescription: "R3", acceptanceCriterionTexts: ["A5"], occurredAt: "2026-06-01T09:05:00.000Z", ...common });
    await createTest({ acceptanceCriterionId: "AC-005", description: "S5", occurredAt: "2026-06-01T09:06:00.000Z", ...common });
    const all = ["TEST-001", "TEST-002", "TEST-003", "TEST-004"].map((id): [string, "passed"] => [id, "passed"]);
    // Give AC-003 a test too, so FEAT-001 can pass.
    await createTest({ acceptanceCriterionId: "AC-003", description: "S6", occurredAt: "2026-06-01T09:07:00.000Z", ...common });
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [...all, ["TEST-006", "passed"], ["TEST-005", "failed"]]);

    let current = await refreshedStore(store);
    let results = await project(current);
    expect(statusOf(results, "FEAT-002")).toBe("failed");
    expect(statusOf(results, "CAP-001")).toBe("failed");

    await deprecateFeature({ featureId: "FEAT-002", reason: "Replaced.", occurredAt: "2026-06-01T09:08:00.000Z", ...common });
    current = await refreshedStore(store);
    results = await project(current);
    expect(statusOf(results, "FEAT-002")).toBe("failed");
    expect(statusOf(results, "CAP-001")).toBe("passed");
    expect(statusOf(results, "PROD-001")).toBe("passed");
    expect(results.testStatusCounts.get("CAP-001")).toEqual({ passed: 4, failed: 0, incomplete: 0, never_run: 0, no_tests: 0 });
  });

  it("gives nodes with some tests but an untested acceptance criterion Partial coverage, unless Failed or Incomplete ranks above it [TEST-136] [TEST-137]", async () => {
    const store = await modelStore();
    const common = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
    // REQ-003 under FEAT-001 has no tests at all; FEAT-002 has no tests anywhere.
    await createRequirement({ featureId: "FEAT-001", description: "R3", acceptanceCriterionTexts: ["A5"], occurredAt: "2026-06-01T09:05:00.000Z", ...common });
    await createFeature({ capabilityId: "CAP-001", name: "Untested", description: "No tests yet.", requirementDescription: "R4", acceptanceCriterionTexts: ["A6"], occurredAt: "2026-06-01T09:06:00.000Z", ...common });
    await createTest({ acceptanceCriterionId: "AC-003", description: "S5", occurredAt: "2026-06-01T09:07:00.000Z", ...common });
    const current = await refreshedStore(store);
    writeRun(current.testEventsDir, "run-1", "2026-06-02T09:00:00Z", ["TEST-001", "TEST-002", "TEST-003", "TEST-004", "TEST-005"].map((id) => [id, "passed"]));

    let results = await project(current);
    expect(statusOf(results, "REQ-003")).toBe("no_tests");
    expect(statusOf(results, "FEAT-002")).toBe("no_tests");
    for (const id of ["FEAT-001", "CAP-001", "PROD-001"]) {
      expect(statusOf(results, id), id).toBe("partial_coverage");
    }

    writeRun(current.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-004", "started"]]);
    results = await project(current);
    expect(statusOf(results, "FEAT-001")).toBe("incomplete");
    writeRun(current.testEventsDir, "run-3", "2026-06-04T09:00:00Z", [["TEST-004", "failed"]]);
    results = await project(current);
    expect(statusOf(results, "FEAT-001")).toBe("failed");
    expect(statusOf(results, "CAP-001")).toBe("failed");
  });

  it("never gives an acceptance criterion Partial coverage [TEST-138]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]]);

    const results = await project(store);
    // AC-001 has one passed and one never-run test; AC-003 has none.
    expect(statusOf(results, "AC-001")).toBe("never_run");
    expect(statusOf(results, "AC-003")).toBe("no_tests");
    for (const id of ["AC-001", "AC-002", "AC-003", "AC-004"]) {
      expect(statusOf(results, id), id).not.toBe("partial_coverage");
    }
    expect(Object.keys(results.testStatusCounts.get("REQ-001") ?? {})).not.toContain("partial_coverage");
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
      await createFeature({ capabilityId: "CAP-001", name: "Second", description: "Second.", requirementDescription: "R3", acceptanceCriterionTexts: ["A5"], occurredAt: "2026-06-01T09:07:00.000Z", ...common });
      await createTest({ acceptanceCriterionId: "AC-005", description: "S6", occurredAt: "2026-06-01T09:08:00.000Z", ...common });
      await setFeatureStatus({ featureId: "FEAT-002", status: "implemented", occurredAt: "2026-06-01T09:09:00.000Z", ...common });
      writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", [...allTests.map((id): [string, "passed"] => [id, "passed"]), ["TEST-006", "failed"]]);

      expect(testResultsCli(store)).toContain("- implemented features: 1 passed, 1 failed, 0 incomplete, 0 never run, 0 with partial coverage, 0 with no tests, 0 stale");
    });

    it("leaves features not recorded as implemented out of the implemented feature counts [TEST-125]", async () => {
      const store = await fullyTestedFeature("evolving");
      writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", allTests.map((id) => [id, "passed"]));

      expect((await project(store)).testStatuses.get("FEAT-001")?.status).toBe("passed");
      expect(testResultsCli(store)).toContain("- implemented features: 0 passed, 0 failed, 0 incomplete, 0 never run, 0 with partial coverage, 0 with no tests, 0 stale");
    });

    it("says how many implemented features are stale [TEST-126]", async () => {
      const store = await fullyTestedFeature("implemented");
      const git = (...args: string[]) => {
        const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: store.root, encoding: "utf8" });
        expect(result.status, result.stderr).toBe(0);
        return result.stdout.trim();
      };
      git("init", "--quiet", "--initial-branch=main");
      git("add", "product-events");
      git("commit", "--quiet", "-m", "model");
      writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", allTests.map((id) => [id, "passed"]), { commit: git("rev-parse", "HEAD") });
      expect(testResultsCli(store)).toContain("- implemented features: 1 passed, 0 failed, 0 incomplete, 0 never run, 0 with partial coverage, 0 with no tests, 0 stale");

      // AC-001's wording changes after the tests ran.
      await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "A1 changed", occurredAt: "2026-06-03T09:00:00.000Z", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
      git("add", "product-events");
      git("commit", "--quiet", "-m", "change AC-001");
      expect(testResultsCli(store)).toContain("- implemented features: 1 passed, 0 failed, 0 incomplete, 0 never run, 0 with partial coverage, 0 with no tests, 1 stale");
    });

    it("lists implemented features whose test status is not Passed [TEST-127]", async () => {
      const store = await fullyTestedFeature("implemented");
      writeRun(store.testEventsDir, "run-1", "2026-06-02T09:00:00Z", allTests.map((id) => [id, "passed"]));
      expect(testResultsCli(store)).not.toContain("- implemented but");

      writeRun(store.testEventsDir, "run-2", "2026-06-03T09:00:00Z", [["TEST-004", "failed"]]);
      expect(testResultsCli(store)).toContain("- implemented but failed: FEAT-001");
    });
  });
});

describe("test results by platform", () => {
  const git = { commit: null, branch: "main", dirty: false };
  const resultsOn = (results: TestResultsProjection, testId: string) =>
    Object.fromEntries((results.tests.get(testId) ?? []).map((entry) => [entry.platform ?? "none", entry.lastResult?.status ?? "never_run"]));
  const statusesOn = (results: TestResultsProjection, id: string) =>
    Object.fromEntries((results.testStatuses.get(id)?.platforms ?? []).map((entry) => [entry.platform ?? "none", entry.result]));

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
    expect(statusesOn(results, "TEST-001")).toEqual({ linux: "failed", windows: "passed" });
    expect(statusesOn(results, "AC-001")).toEqual({ linux: "failed", windows: "never_run" });
    // A node's status is only ever per platform.
    expect(Object.keys(results.testStatuses.get("TEST-001")!)).toEqual(["coverage", "platforms"]);
  });

  it("shows a skip on one platform without affecting another platform's pass [TEST-226]", async () => {
    const store = await modelStore();
    writeRun(store.testEventsDir, "run-linux", "2026-06-02T09:00:00Z", [["TEST-001", "passed"]], { platform: "linux" });
    writeRun(store.testEventsDir, "run-windows", "2026-06-03T09:00:00Z", [["TEST-001", "skipped"]], { platform: "windows" });

    const results = await projectAll(store, { platforms: ["linux", "windows"] });
    const [linux, windows] = results.testStatuses.get("TEST-001")!.platforms;
    expect(linux).toMatchObject({ platform: "linux", result: "passed", skipped: false });
    expect(windows).toMatchObject({ platform: "windows", result: "never_run", skipped: true });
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
    expect(statusesOn(results, "REQ-001")).toEqual({ linux: "passed", windows: "failed", none: "never_run" });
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
      expect(statusesOn(results, id), id).toEqual({ linux: "failed", windows: "passed" });
    }
    // Coverage is shown once, apart from the platforms: AC-003 has no tests.
    expect(results.testStatuses.get("PROD-001")?.coverage).toBe("partial_coverage");
  });
});
