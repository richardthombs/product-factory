// SPDX-License-Identifier: GPL-3.0-or-later
// Recording test results from runners outside vitest: the ./recorder export,
// the record-test-run command, and the projections treating those results the
// same as vitest-recorded ones. Runs are recorded into temporary folders only.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { currentPlatform, validateTestResultEvent } from "../src/testResults/events.js";
import { projectTestResults, latestOutcome } from "../src/testResults/projectResults.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { markedTestIds, TestRunWriter } from "../src/testResults/recorder.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createTest } from "../src/commands/createTest.js";
import { changeTest } from "../src/commands/changeTest.js";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { createWorkPackage } from "../src/commands/workPackages.js";
import { addDeliverableCriterion, createDeliverable } from "../src/commands/deliverables.js";
import { setDeliverableStatus } from "../src/commands/deliverableStatus.js";
import { replayEvents } from "../src/projection/replay.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { REPO_ROOT, runCli, runCliWithInput, runTool, type CliRun } from "./helpers/cli.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

async function tempDir(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(directory);
  return directory;
}

/** The environment a runner outside this test run records with: never seen as CI. */
const runnerEnv = () => {
  const env = { ...process.env };
  for (const key of ["PRODUCT_TEST_EVENTS_DIR", "CI", "TF_BUILD", "GITHUB_ACTIONS", "VITEST", "VITEST_POOL_ID", "VITEST_WORKER_ID"]) {
    delete env[key];
  }
  return env;
};

async function readJsonLines(file: string): Promise<Array<Record<string, unknown>>> {
  return (await readFile(file, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
}

const keySet = (event: Record<string, unknown>) => Object.keys(event).sort();

/** The key sets of a run's events, by event type, as a set of "type: key1 key2 ..." lines. */
function shapeOf(events: Array<Record<string, unknown>>): string[] {
  return [...new Set(events.map((event) => `${event.type}: ${Object.keys(event).sort().join(" ")}`))].sort();
}

/** A store with product, capability, a feature with a requirement and its criteria, and a scenario under each criterion. */
async function storeWithScenarios(scenarioCount = 2): Promise<{ root: string; eventsRoot: string; modelRoot: string; testEventsDir: string }> {
  const root = await tempDir("any-runner-");
  const eventsRoot = path.join(root, "product-events");
  const modelRoot = path.join(root, "product-model");
  const testEventsDir = path.join(root, "test-events");
  mkdirSync(testEventsDir);
  const folders = { eventsRoot, modelRoot };
  await createProduct({ name: "Sample", description: "A product used as test data.", ...folders });
  await createCapability({ name: "Plan", description: "Planning.", ...folders });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "Plans",
    description: "Keeps plans.",
    requirementDescription: "The system shall keep plans.",
    acceptanceCriterionTexts: ["Given a plan, when saved, then it is kept.", "Given plans, when listed, then each appears once."],
    ...folders,
  });
  for (let index = 1; index <= scenarioCount; index += 1) {
    await createTest({ acceptanceCriterionId: `AC-${String(index).padStart(3, "0")}`, description: `Scenario ${index}.`, ...folders });
  }
  return { root, eventsRoot, modelRoot, testEventsDir };
}

/** The projection over a store's test-events folder. */
async function project(store: { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string }) {
  const validation = await validateEvents(store.eventsRoot);
  expect(validation.errors).toEqual([]);
  return projectTestResults({
    read: await readTestEvents(store.testEventsDir),
    state: replayEvents(validation.events),
    productEvents: validation.events,
    repoRoot: store.root,
  });
}

describe("recording a run from any runner", () => {
  // Runs the vitest reporter fixture once, in a separate vitest process, so the
  // events a non-vitest runner writes can be compared against the reporter's.
  let reporterShape: string[];
  beforeAll(async () => {
    const eventsDir = await tempDir("any-runner-reporter-");
    const run = await new Promise<number>((resolve) => {
      execFile(
        process.execPath,
        [path.join(REPO_ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--config", "product-tools/tests/fixtures/vitest-reporter/vitest.config.ts"],
        { cwd: REPO_ROOT, env: { ...process.env, PRODUCT_TEST_EVENTS_DIR: eventsDir }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
        (error) => resolve(error ? Number((error as { code?: number }).code ?? 1) : 0),
      );
    });
    // The fixture contains failing tests on purpose, so vitest exits with 1.
    expect(run).toBe(1);
    const events = (await readTestEvents(eventsDir)).events.map(({ event }) => event as unknown as Record<string, unknown>);
    reporterShape = shapeOf(events);
  }, 120_000);

  it("writes one schema-valid run file through the recorder export, in the vitest reporter's exact event format [TEST-PLACEHOLDER-518a]", async () => {
    const eventsDir = await tempDir("any-runner-writer-");
    const git = { commit: "0123456789abcdef0123456789abcdef01234567", branch: "main", dirty: false };
    const writer = TestRunWriter.start({ eventsDir, git, framework: "node:test" });
    expect(markedTestIds("passes [TEST-001] and re-checks [TEST-002]")).toEqual(["TEST-001", "TEST-002"]);
    for (const testId of ["TEST-001", "TEST-002", "TEST-003"]) {
      writer.testStarted(testId, `sample.test.ts > ${testId}`);
    }
    writer.testFinished({ testId: "TEST-001", name: "sample.test.ts > TEST-001", status: "passed", durationMs: 12 });
    writer.testFinished({ testId: "TEST-002", name: "sample.test.ts > TEST-002", status: "failed", durationMs: 8, message: "expected 2 to be 3" });
    writer.testFinished({ testId: "TEST-003", name: "sample.test.ts > TEST-003", status: "passed", durationMs: 4, flaky: true });
    writer.finish(250);

    expect(await readdir(eventsDir)).toEqual([`${writer.runId}.jsonl`]);
    const events = (await readJsonLines(writer.file)) as Array<Record<string, unknown>>;
    for (const event of events) {
      expect(validateTestResultEvent(event), JSON.stringify(event)).toEqual([]);
    }
    expect(events[0]).toMatchObject({ type: "run_started", framework: "node:test", sequence: 1, run_id: writer.runId });
    expect(events.at(-1)).toMatchObject({ type: "run_finished", sequence: events.length });
    expect(events.filter((event) => event.type === "run_started")).toHaveLength(1);
    expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index + 1));

    // The same event shapes the vitest reporter writes for the same kinds of results:
    // one run_started naming the framework, test_started and test_finished per scenario, run_finished.
    const shape = shapeOf(events);
    for (const line of reporterShape) {
      const type = line.slice(0, line.indexOf(":"));
      expect(shape, `no ${type} event like the vitest reporter's`).toContain(line);
    }
    // The reporter's own per-scenario event shapes appear here unchanged.
    const reporterFinished = reporterShape.filter((line) => line.startsWith("test_finished: "));
    const ownFinished = shape.filter((line) => line.startsWith("test_finished: "));
    expect(ownFinished).toEqual(reporterFinished);
  }, 120_000);

  it("records outcomes from a JSON document with record-test-run, refusing malformed documents [TEST-PLACEHOLDER-518b]", async () => {
    const root = await tempDir("any-runner-cli-");
    mkdirSync(path.join(root, "product-events"));
    const document = JSON.stringify({
      framework: "node:test",
      results: [
        { testId: "TEST-001", status: "passed", durationMs: 12, name: "sample.test.ts > passes [TEST-001]" },
        { testId: "TEST-002", status: "failed", durationMs: 8, message: "expected 2 to be 3" },
      ],
    });
    const eventsDir = path.join(root, "test-events");

    /** Asserts the one run recorded so far, then removes it. */
    const expectOneRun = async (run: CliRun, label: string) => {
      expect(run.code, run.stderr).toBe(0);
      expect(run.stdout).toContain("2 result(s) from node:test");
      const files = (await readdir(eventsDir)).filter((name) => name.endsWith(".jsonl"));
      expect(files, label).toHaveLength(1);
      const events = (await readJsonLines(path.join(eventsDir, files[0]))) as Array<Record<string, unknown>>;
      for (const event of events) {
        expect(validateTestResultEvent(event), JSON.stringify(event)).toEqual([]);
      }
      expect(events[0], label).toMatchObject({ type: "run_started", framework: "node:test" });
      expect(events.filter((event) => event.type === "test_started"), label).toHaveLength(2);
      expect(events.filter((event) => event.type === "test_finished"), label).toEqual([
        expect.objectContaining({ test_id: "TEST-001", status: "passed", duration_ms: 12 }),
        expect.objectContaining({ test_id: "TEST-002", status: "failed", message: "expected 2 to be 3" }),
      ]);
      expect(events.at(-1), label).toMatchObject({ type: "run_finished" });
      await rm(path.join(eventsDir, files[0]));
    };

    // From standard input, and from a file with --file: each records its own run.
    await expectOneRun(
      await runCliWithInput("product-tools/src/cli/record-test-run.ts", [], root, { input: document }),
      "stdin",
    );
    const file = path.join(root, "outcomes.json");
    writeFileSync(file, document, "utf8");
    await expectOneRun(await runTool("record-test-run", ["--file", "outcomes.json"], root, runnerEnv()), "--file");

    // Malformed documents fail with a clear message and write nothing.
    const malformed: Array<[string, RegExp]> = [
      ["not json", /not valid JSON/],
      [JSON.stringify({ results: [{ status: "passed" }] }), /testId/],
      [JSON.stringify({ results: [{ testId: "ac-1", status: "passed" }] }), /TEST id/],
      [JSON.stringify({ results: [{ testId: "TEST-001", status: "broken" }] }), /status/],
      [JSON.stringify({ framework: "", results: [] }), /framework/],
      [JSON.stringify({ results: "no" }), /results/],
    ];
    for (const [text, message] of malformed) {
      const run = await runCliWithInput("product-tools/src/cli/record-test-run.ts", [], root, { input: text });
      expect(run.code, text).toBe(1);
      expect(run.stderr, text).toMatch(message);
    }
    expect(await readdir(path.join(root, "test-events"))).toEqual([]);
  });
});

describe("reading results recorded by any runner", () => {
  it("loads node:test results without error and reports the framework as what ran, not as vitest [TEST-PLACEHOLDER-519]", async () => {
    const store = await storeWithScenarios(1);

    // A run with no framework field, then one recorded by node:test: the later one is the latest result.
    const plain = await runCliWithInput("product-tools/src/cli/record-test-run.ts", [], store.root, {
      input: JSON.stringify({ results: [{ testId: "TEST-001", status: "passed", durationMs: 1 }] }),
    });
    expect(plain.code, plain.stderr).toBe(0);
    const recorded = await runCliWithInput("product-tools/src/cli/record-test-run.ts", [], store.root, {
      input: JSON.stringify({ framework: "node:test", results: [{ testId: "TEST-001", status: "passed", durationMs: 1 }] }),
    });
    expect(recorded.code, recorded.stderr).toBe(0);

    const results = await project(store);
    expect(results.problems).toEqual([]);
    const latest = results.tests.get("TEST-001")?.[0]?.lastResult;
    expect(latest).toMatchObject({ status: "passed", framework: "node:test" });
    expect(latest?.framework).not.toBe("vitest");
    expect(results.runs.map((run) => run.framework)).toEqual([null, "node:test"]);

    // test-results reports the framework of each run, and shows "(not recorded)" when none was recorded.
    const summary = await runCli("product-tools/src/cli/test-results.ts", [], store.root);
    expect(summary.code, summary.stderr).toBe(0);
    expect(summary.stdout).toContain("framework node:test");
    expect(summary.stdout).toContain("framework (not recorded)");
    expect(summary.stdout).not.toContain("framework vitest");
  });

  it("shows only the latest outcome when a scenario is recorded twice, and ignores an id not in the model [TEST-PLACEHOLDER-520]", async () => {
    const store = await storeWithScenarios(2);

    // A node:test run failing TEST-001 and an id the model does not know, then a later run passing TEST-001.
    const first = await runCliWithInput("product-tools/src/cli/record-test-run.ts", [], store.root, {
      input: JSON.stringify({
        framework: "node:test",
        results: [
          { testId: "TEST-001", status: "failed", durationMs: 5, message: "boom" },
          { testId: "TEST-002", status: "passed", durationMs: 5 },
          { testId: "TEST-999", status: "failed", durationMs: 5, message: "not in the model" },
        ],
      }),
    });
    expect(first.code, first.stderr).toBe(0);
    const second = await runCliWithInput("product-tools/src/cli/record-test-run.ts", [], store.root, {
      input: JSON.stringify({ framework: "node:test", results: [{ testId: "TEST-001", status: "passed", durationMs: 5 }] }),
    });
    expect(second.code, second.stderr).toBe(0);

    const results = await project(store);
    const latest = results.tests.get("TEST-001")?.[0];
    expect(latest?.lastResult?.status).toBe("passed");
    expect(latestOutcome(latest!)).toBe("passed");
    // The failed earlier recording is superseded: nothing remembers it.
    expect(latest?.failingSince).toBeNull();
    expect(latest?.lastResult?.message).toBeNull();

    // An outcome whose id matches no scenario lands in orphans and changes no status anywhere.
    expect([...results.orphans.keys()]).toEqual(["TEST-999"]);
    expect(results.tests.has("TEST-999")).toBe(false);
    const status = results.testStatusOfAcceptanceCriteria(["AC-001", "AC-002"]);
    expect(status.platforms[0]).toMatchObject({ status: "all_passed", passed: 2, failed: 0 });
  });
});

describe("framework-neutral evidence in the delivery done-gate", () => {
  it("passes set-deliverable-status done on locally recorded node:test evidence, naming the run and platform [TEST-PLACEHOLDER-521]", async () => {
    const store = await storeWithScenarios(1);
    const folders = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
    await createWorkPackage({ name: "Plans", brief: "Build plans.", ...folders });
    await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "Plan criteria", description: "What plans do.", ...folders });
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...folders });

    // The scenario passes in a run recorded by node:test through the record-test-run command.
    const run = await runCliWithInput("product-tools/src/cli/record-test-run.ts", [], store.root, {
      input: JSON.stringify({ framework: "node:test", results: [{ testId: "TEST-001", status: "passed", durationMs: 3, name: "plans.test.ts > keeps a plan [TEST-001]" }] }),
    });
    expect(run.code, run.stderr).toBe(0);
    const [runFile] = await readdir(store.testEventsDir);
    const runId = runFile.replace(/\.jsonl$/, "");

    // The gate passes on that evidence: the run and its platform are recorded with it.
    const platform = currentPlatform().os;
    const result = await setDeliverableStatus({
      deliverableId: "DEL-001",
      status: "done",
      ...folders,
      testEventsDir: store.testEventsDir,
      platform,
      commit: null,
    });
    expect(result.status).toBe("done");
    expect(result.evidence?.runs).toEqual([{ run_id: runId, source: "local", platform, dirty: false }]);
  });

  it("counts a recorded pass reworded away as needing a re-run, for the scenario and its criterion alike [TEST-PLACEHOLDER-522]", async () => {
    const store = await storeWithScenarios(2);
    const record = async (input: object): Promise<CliRun> =>
      runCliWithInput("product-tools/src/cli/record-test-run.ts", [], store.root, { input: JSON.stringify(input) });

    const pass = await record({
      framework: "node:test",
      results: [
        { testId: "TEST-001", status: "passed", durationMs: 3 },
        { testId: "TEST-002", status: "passed", durationMs: 3 },
      ],
    });
    expect(pass.code, pass.stderr).toBe(0);
    expect((await project(store)).testStatusOfAcceptanceCriteria(["AC-001", "AC-002"]).platforms[0]?.status).toBe("all_passed");

    // Rewording the scenario invalidates its recorded pass, exactly as a vitest-recorded one would.
    const reworded = await changeTest({
      testId: "TEST-001",
      description: "A clearer description of the same scenario.",
      eventsRoot: store.eventsRoot,
      modelRoot: store.modelRoot,
      testEventsDir: store.testEventsDir,
    });
    expect(reworded.invalidatedTestIds).toEqual(["TEST-001"]);

    const afterReword = await project(store);
    expect(latestOutcome(afterReword.tests.get("TEST-001")![0]!)).toBe("needs_rerun");
    const status = afterReword.testStatusOfAcceptanceCriteria(["AC-001", "AC-002"]);
    expect(status.platforms[0]).toMatchObject({ status: "some_passed", passed: 1, needsRerun: 1 });

    // A fresh pass clears it; rewording another criterion then invalidates its scenario the same way.
    const again = await record({ framework: "node:test", results: [{ testId: "TEST-001", status: "passed", durationMs: 3 }] });
    expect(again.code, again.stderr).toBe(0);
    expect((await project(store)).testStatusOfAcceptanceCriteria(["AC-001", "AC-002"]).platforms[0]?.status).toBe("all_passed");
    await changeAcceptanceCriterion({
      acceptanceCriterionId: "AC-002",
      text: "Given plans, when listed, then each appears once with its owner.",
      eventsRoot: store.eventsRoot,
      modelRoot: store.modelRoot,
      testEventsDir: store.testEventsDir,
    });

    const results = await project(store);
    expect(latestOutcome(results.tests.get("TEST-001")![0]!)).toBe("passed");
    expect(latestOutcome(results.tests.get("TEST-002")![0]!)).toBe("needs_rerun");
    const final = results.testStatusOfAcceptanceCriteria(["AC-001", "AC-002"]);
    expect(final.platforms[0]).toMatchObject({ status: "some_passed", passed: 1, needsRerun: 1 });
  });
});