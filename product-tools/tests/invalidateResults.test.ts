import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { changeTest } from "../src/commands/changeTest.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import { deprecateTest } from "../src/commands/deprecateEntity.js";
import { replayEvents } from "../src/projection/replay.js";
import { validateTestResultEvent } from "../src/testResults/events.js";
import { latestOutcome, projectTestResults } from "../src/testResults/projectResults.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { TestRunWriter } from "../src/testResults/writer.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string };

/** A store with AC-001 tested by TEST-001 and TEST-002. */
async function newStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "invalidate-"));
  roots.push(root);
  const store = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model"), testEventsDir: path.join(root, "test-events") };
  const folders = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
  await createProduct({ name: "Sample", description: "A product used as test data.", ...folders });
  await createCapability({ name: "Plan", description: "Planning.", ...folders });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "Plans",
    description: "Keeps plans.",
    requirementDescription: "The system shall keep plans.",
    acceptanceCriterionTexts: ["Given a plan, when saved, then it is kept."],
    ...folders,
  });
  await createTest({ acceptanceCriterionId: "AC-001", description: "Save a plan and read it back.", ...folders });
  await createTest({ acceptanceCriterionId: "AC-001", description: "Save two plans.", ...folders });
  return store;
}

/** Every line of every file in the test-events folder, parsed. */
async function testEventLines(store: Store): Promise<Array<Record<string, unknown>>> {
  const files = (await readdir(store.testEventsDir)).filter((name) => name.endsWith(".jsonl"));
  const lines = await Promise.all(files.map(async (name) => (await readFile(path.join(store.testEventsDir, name), "utf8")).trim().split("\n")));
  return lines.flat().map((line) => JSON.parse(line));
}

/** Every product event and model file, as text. */
async function productFiles(store: Store): Promise<string> {
  const read = async (folder: string): Promise<string[]> => {
    const entries = await readdir(folder, { withFileTypes: true });
    const texts = await Promise.all(entries.map((entry) => (entry.isDirectory() ? read(path.join(folder, entry.name)) : readFile(path.join(folder, entry.name), "utf8").then((text) => [text]))));
    return texts.flat();
  };
  return [...(await read(store.eventsRoot)), ...(await read(store.modelRoot))].join("\n");
}

/** Records a finished local run on a platform in which every test listed passed, starting at the time given. */
function passingRun(store: Store, os: string, at: number, testIds: string[], importedFrom?: string): void {
  let time = at;
  const writer = TestRunWriter.start({
    eventsDir: importedFrom ? path.join(store.testEventsDir, "imported", importedFrom) : store.testEventsDir,
    git: { commit: null, branch: "main", dirty: false },
    source: importedFrom ? "ci" : "local",
    platform: { os, arch: "x64", runtime: "node", runtime_version: "24.0.0" },
    now: () => new Date((time += 1000)),
  });
  for (const testId of testIds) {
    writer.testStarted(testId);
    writer.testFinished({ testId, status: "passed", durationMs: 5 });
  }
  writer.finish();
}

async function project(store: Store, platforms: string[]) {
  const { events } = await validateEvents(store.eventsRoot);
  return projectTestResults({ read: await readTestEvents(store.testEventsDir), state: replayEvents(events), productEvents: events, repoRoot: store.root, platforms });
}

describe("invalidating test results", () => {
  it("writes one results_invalidated test result event for the criterion's live scenarios, and nothing in the product [TEST-451]", async () => {
    const store = await newStore();
    await deprecateTest({ testId: "TEST-002", reason: "Covered by TEST-001.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

    const result = await changeAcceptanceCriterion({
      acceptanceCriterionId: "AC-001",
      text: "Given a plan, when saved, then it is kept with its date.",
      eventsRoot: store.eventsRoot,
      modelRoot: store.modelRoot,
      testEventsDir: store.testEventsDir,
    });

    expect(result.invalidatedTestIds).toEqual(["TEST-001"]);
    const lines = await testEventLines(store);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ schema_version: 1, sequence: 1, type: "results_invalidated", test_ids: ["TEST-001"], product_event_id: result.eventId });
    expect(validateTestResultEvent(lines[0])).toEqual([]);
    expect(await productFiles(store)).not.toMatch(/invalidat/i);
  });

  it("writes a results_invalidated test result event for a reworded scenario, and none when only its platforms change [TEST-452]", async () => {
    const store = await newStore();
    const folders = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot, testEventsDir: store.testEventsDir };

    const result = await changeTest({ testId: "TEST-002", description: "Save two plans and list them.", ...folders });

    expect(result.invalidatedTestIds).toEqual(["TEST-002"]);
    expect(await testEventLines(store)).toEqual([expect.objectContaining({ type: "results_invalidated", test_ids: ["TEST-002"], product_event_id: result.eventId })]);

    const platformsOnly = await changeTest({ testId: "TEST-002", excludedPlatforms: ["windows"], ...folders });
    expect(platformsOnly.invalidatedTestIds).toEqual([]);
    expect(await testEventLines(store)).toHaveLength(1);
  });

  it("shows an invalidated scenario as needing a re-run on every platform, local or imported, counting as not passed [TEST-453]", async () => {
    const store = await newStore();
    const before = Date.now() - 3_600_000;
    passingRun(store, "windows", before, ["TEST-001", "TEST-002"]);
    passingRun(store, "linux", before, ["TEST-001", "TEST-002"], "github");
    await changeTest({ testId: "TEST-001", description: "Save a plan and read back its date.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot, testEventsDir: store.testEventsDir });

    const results = await project(store, ["linux", "windows"]);

    expect(results.tests.get("TEST-001")!.map((result) => [result.platform, latestOutcome(result), result.lastResult?.status])).toEqual([
      ["linux", "needs_rerun", "passed"],
      ["windows", "needs_rerun", "passed"],
    ]);
    expect(results.tests.get("TEST-002")!.map(latestOutcome)).toEqual(["passed", "passed"]);
    expect(results.testStatuses.get("AC-001")!.platforms.map(({ platform, status, passed, failed, needsRerun }) => ({ platform, status, passed, failed, needsRerun }))).toEqual([
      { platform: "linux", status: "some_passed", passed: 1, failed: 0, needsRerun: 1 },
      { platform: "windows", status: "some_passed", passed: 1, failed: 0, needsRerun: 1 },
    ]);
    // The invalidation is not a run.
    expect(results.runCount).toBe(2);
  });

  it("counts a later result on one platform, leaving the others needing a re-run [TEST-454]", async () => {
    const store = await newStore();
    const before = Date.now() - 3_600_000;
    passingRun(store, "windows", before, ["TEST-001"]);
    passingRun(store, "linux", before, ["TEST-001"], "github");
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when saved, then it is kept with its date.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot, testEventsDir: store.testEventsDir });
    passingRun(store, "windows", Date.now() + 60_000, ["TEST-001"]);

    const results = await project(store, ["linux", "windows"]);

    expect(results.tests.get("TEST-001")!.map((result) => [result.platform, latestOutcome(result)])).toEqual([
      ["linux", "needs_rerun"],
      ["windows", "passed"],
    ]);
    // TEST-002 never ran anywhere, so it stays never run rather than needing a re-run.
    expect(results.tests.get("TEST-002")!.map(latestOutcome)).toEqual(["never_run", "never_run"]);
  });
});
