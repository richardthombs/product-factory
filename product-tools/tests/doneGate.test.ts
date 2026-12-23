import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import { addDeliverableCriterion, createDeliverable } from "../src/commands/deliverables.js";
import { setDeliverableStatus } from "../src/commands/deliverableStatus.js";
import { createWorkPackage } from "../src/commands/workPackages.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const execFileAsync = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string };

/**
 * A store with AC-001 tested by TEST-001 and AC-002 with no test, and WP-001
 * holding DEL-001, a criteria deliverable with the criteria given.
 */
async function newStore(criteria: string[] = ["AC-001"]): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "done-gate-"));
  roots.push(root);
  const store = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model"), testEventsDir: path.join(root, "test-events") };
  const folders = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
  await mkdir(store.testEventsDir, { recursive: true });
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
  await createTest({ acceptanceCriterionId: "AC-001", description: "Save a plan and read it back.", ...folders });
  await createWorkPackage({ name: "Plans", brief: "Build plans.", ...folders });
  await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "Plan criteria", description: "What plans do.", ...folders });
  for (const criterion of criteria) {
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: criterion, ...folders });
  }
  return store;
}

type Run = { runId: string; os?: string; commit?: string; dirty?: boolean; minute?: number; importedFrom?: string; outcomes: Record<string, "passed" | "failed"> };

/** Writes a finished run in which each listed test has the outcome given: local, or imported from CI into imported/<source>/. */
async function writeRun(store: Store, run: Run): Promise<void> {
  let sequence = 0;
  const line = (body: Record<string, unknown>) =>
    JSON.stringify({ schema_version: 1, run_id: run.runId, sequence: ++sequence, occurred_at: new Date(Date.UTC(2026, 5, 1, 10, run.minute ?? 0, sequence)).toISOString(), ...body });
  const lines = [
    line({ type: "run_started", commit: run.commit ?? null, branch: "main", dirty: run.dirty ?? false, source: run.importedFrom ? "ci" : "local", platform: { os: run.os ?? "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } }),
  ];
  for (const [testId, status] of Object.entries(run.outcomes)) {
    lines.push(line({ type: "test_started", test_id: testId }));
    lines.push(line({ type: "test_finished", test_id: testId, status, duration_ms: 5, ...(status === "failed" ? { message: `${testId} failed` } : {}) }));
  }
  lines.push(line({ type: "run_finished" }));
  const folder = run.importedFrom ? path.join(store.testEventsDir, "imported", run.importedFrom) : store.testEventsDir;
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `${run.runId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
}

/** Sets DEL-001 to done as if on a Linux machine, recording no commit unless one is given. */
const setDone = (store: Store, options: { commit?: string | null; platform?: string } = {}) =>
  setDeliverableStatus({
    deliverableId: "DEL-001",
    status: "done",
    eventsRoot: store.eventsRoot,
    modelRoot: store.modelRoot,
    testEventsDir: store.testEventsDir,
    platform: options.platform ?? "linux",
    commit: options.commit === undefined ? null : options.commit,
  });

async function statusEvents(store: Store) {
  const { events } = await validateEvents(store.eventsRoot);
  return events.filter(({ event }) => event.type === "DeliverableStatusChanged").map(({ event }) => event.payload);
}

async function gitRepo(store: Store) {
  const git = async (...args: string[]) => (await execFileAsync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: store.root })).stdout.trim();
  await git("init", "--quiet");
  await git("add", "product-events");
  await git("commit", "--quiet", "-m", "Specified");
  return git;
}

describe("the done gate", () => {
  it("refuses a criteria deliverable with a criterion that has no test scenario, naming it [TEST-441]", async () => {
    const store = await newStore(["AC-001", "AC-002"]);
    await writeRun(store, { runId: "run-1", outcomes: { "TEST-001": "passed" } });

    await expect(setDone(store)).rejects.toThrow(/DEL-001 cannot be done until local test runs show every test scenario under its criteria passing:\n- AC-002 has no test scenario$/);
    expect(await statusEvents(store)).toEqual([]);
  });

  it("refuses a scenario whose latest local result failed, is missing or is stale, and ignores CI failures [TEST-446]", async () => {
    const store = await newStore();
    const git = await gitRepo(store);
    const specified = await git("rev-parse", "HEAD");

    await writeRun(store, { runId: "run-1", commit: specified, outcomes: { "TEST-001": "failed" } });
    await expect(setDone(store)).rejects.toThrow("- TEST-001 (AC-001) on linux: failed");

    await createTest({ acceptanceCriterionId: "AC-001", description: "List a saved plan.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
    await writeRun(store, { runId: "run-2", commit: specified, minute: 1, outcomes: { "TEST-001": "passed" } });
    await expect(setDone(store)).rejects.toThrow(/- TEST-002 \(AC-001\): never run$/);

    // A run imported from CI does not count as local.
    await writeRun(store, { runId: "run-ci", importedFrom: "github", commit: specified, minute: 2, outcomes: { "TEST-002": "passed" } });
    await expect(setDone(store)).rejects.toThrow(/- TEST-002 \(AC-001\): never run$/);

    await writeRun(store, { runId: "run-3", commit: specified, minute: 3, outcomes: { "TEST-001": "passed", "TEST-002": "passed" } });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when saved, then it is kept with its date.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
    await git("add", "product-events");
    await git("commit", "--quiet", "-m", "Reworded");
    const reworded = await git("rev-parse", "HEAD");
    await expect(setDone(store)).rejects.toThrow("- TEST-001 (AC-001) on linux: stale, because it passed before its criterion last changed");
    expect(await statusEvents(store)).toEqual([]);

    // Passing locally after the change is enough, even with a later failure imported from CI on another platform.
    await writeRun(store, { runId: "run-4", commit: reworded, minute: 4, outcomes: { "TEST-001": "passed", "TEST-002": "passed" } });
    await writeRun(store, { runId: "run-ci-2", importedFrom: "github", os: "macos", commit: reworded, minute: 5, outcomes: { "TEST-001": "failed", "TEST-002": "passed" } });
    expect((await setDone(store)).evidence?.runs?.map((run) => run.run_id)).toEqual(["run-4"]);
  });

  it("accepts a criteria deliverable whose scenarios passed only in local runs [TEST-443]", async () => {
    const store = await newStore();
    await writeRun(store, { runId: "run-1", outcomes: { "TEST-001": "passed" } });

    const result = await setDone(store);

    expect(result.status).toBe("done");
    expect(result.evidence?.runs).toEqual([{ run_id: "run-1", source: "local", platform: "linux", dirty: false }]);
  });

  it("accepts a local pass on one platform when others are declared, recording that run [TEST-447]", async () => {
    const store = await newStore();
    await writeFile(path.join(store.root, "product-factory.config.json"), JSON.stringify({ testResults: { platforms: ["linux", "windows", "macos"] } }), "utf8");
    await writeRun(store, { runId: "run-windows", os: "windows", outcomes: { "TEST-001": "passed" } });

    const result = await setDone(store, { platform: "windows" });

    expect(result.status).toBe("done");
    expect(result.evidence?.runs).toEqual([{ run_id: "run-windows", source: "local", platform: "windows", dirty: false }]);
  });

  it("records the current commit and every run used, with source, platform, commit and uncommitted changes [TEST-445]", async () => {
    const store = await newStore();
    await createTest({ acceptanceCriterionId: "AC-001", description: "List a saved plan.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
    const git = await gitRepo(store);
    const head = await git("rev-parse", "HEAD");
    await writeRun(store, { runId: "run-1", commit: head, dirty: true, outcomes: { "TEST-001": "passed" } });
    await writeRun(store, { runId: "run-2", os: "windows", commit: head, minute: 1, outcomes: { "TEST-002": "passed" } });

    await setDeliverableStatus({ deliverableId: "DEL-001", status: "done", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot, testEventsDir: store.testEventsDir, platform: "linux" });

    expect(await statusEvents(store)).toEqual([
      {
        deliverable_id: "DEL-001",
        status: "done",
        evidence: {
          commit: head,
          runs: [
            { run_id: "run-1", source: "local", platform: "linux", commit: head, dirty: true },
            { run_id: "run-2", source: "local", platform: "windows", commit: head, dirty: false },
          ],
        },
      },
    ]);
  });

  it("leaves out a scenario excluded from this machine's platform", async () => {
    const store = await newStore();
    await createTest({ acceptanceCriterionId: "AC-001", description: "Use a Unix socket.", excludedPlatforms: ["windows"], eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
    await writeRun(store, { runId: "run-windows", os: "windows", outcomes: { "TEST-001": "passed" } });

    expect((await setDone(store, { platform: "windows" })).status).toBe("done");
    await expect(setDeliverableStatus({ deliverableId: "DEL-001", status: "not-started", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot })).resolves.toBeTruthy();
    await expect(setDone(store, { platform: "linux" })).rejects.toThrow("- TEST-002 (AC-001): never run");
  });
});