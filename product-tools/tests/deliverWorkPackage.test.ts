import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import {
  addDeliverableCriterion,
  changeDeliverable,
  createDeliverable,
  deprecateDeliverable,
  moveDeliverable,
  moveDeliverableCriterion,
  removeDeliverableCriterion,
  updateDeliverableCriterion,
} from "../src/commands/deliverables.js";
import { setDeliverableStatus } from "../src/commands/deliverableStatus.js";
import { deliverWorkPackage } from "../src/commands/deliverWorkPackage.js";
import { addWorkPackageLink, changeWorkPackage, createWorkPackage, removeWorkPackageLink } from "../src/commands/workPackages.js";
import { replayEvents } from "../src/projection/replay.js";
import { reconcileEvents } from "../src/reconciliation/reconcileEvents.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const execFileAsync = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string };

const folders = (store: Store) => ({ eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

/**
 * A store with AC-001 tested by TEST-001 and AC-002 tested by TEST-002; WP-001
 * holding DEL-001, a criteria deliverable with AC-001, and DEL-002, a task; and
 * WP-002 holding DEL-003, an empty criteria deliverable.
 */
async function newStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "deliver-"));
  roots.push(root);
  const store = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model"), testEventsDir: path.join(root, "test-events") };
  await createProduct({ name: "Sample", description: "A product used as test data.", ...folders(store) });
  await createCapability({ name: "Plan", description: "Planning.", ...folders(store) });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "Plans",
    description: "Keeps plans.",
    requirementDescription: "The system shall keep plans.",
    acceptanceCriterionTexts: ["Given a plan, when saved, then it is kept.", "Given plans, when listed, then each appears once."],
    ...folders(store),
  });
  await createTest({ acceptanceCriterionId: "AC-001", description: "Save a plan and read it back.", ...folders(store) });
  await createTest({ acceptanceCriterionId: "AC-002", description: "List two plans.", ...folders(store) });
  await createWorkPackage({ name: "Plans", brief: "Build plans.", ...folders(store) });
  await createWorkPackage({ name: "Lists", brief: "Build lists.", ...folders(store) });
  await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "Plan criteria", description: "What plans do.", ...folders(store) });
  await createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Describe plans.", doneWhen: "The README describes plans.", ...folders(store) });
  await createDeliverable({ workPackageId: "WP-002", kind: "criteria", name: "List criteria", description: "What lists do.", ...folders(store) });
  await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...folders(store) });
  return store;
}

/** Writes a finished local Linux run in which each listed test has the outcome given, starting at the time given. */
async function writeRun(store: Store, runId: string, at: number, outcomes: Record<string, "passed" | "failed">): Promise<void> {
  let sequence = 0;
  const line = (body: Record<string, unknown>) =>
    JSON.stringify({ schema_version: 1, run_id: runId, sequence: ++sequence, occurred_at: new Date(at + sequence * 1000).toISOString(), ...body });
  const lines = [line({ type: "run_started", commit: null, branch: "feature", dirty: false, source: "local", platform: { os: "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } })];
  for (const [testId, status] of Object.entries(outcomes)) {
    lines.push(line({ type: "test_started", test_id: testId }));
    lines.push(line({ type: "test_finished", test_id: testId, status, duration_ms: 5, ...(status === "failed" ? { message: `${testId} failed` } : {}) }));
  }
  lines.push(line({ type: "run_finished" }));
  await mkdir(store.testEventsDir, { recursive: true });
  await writeFile(path.join(store.testEventsDir, `${runId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
}

const onLinux = (store: Store) => ({ ...folders(store), testEventsDir: store.testEventsDir, platform: "linux" });

/** Passes TEST-001 locally and sets DEL-001 and DEL-002 done, so WP-001 can be delivered. */
async function finishWorkPackage(store: Store): Promise<void> {
  await writeRun(store, "run-1", Date.now() - 3_600_000, { "TEST-001": "passed" });
  await setDeliverableStatus({ deliverableId: "DEL-001", status: "done", commit: null, ...onLinux(store) });
  await setDeliverableStatus({ deliverableId: "DEL-002", status: "done", commit: null, ...onLinux(store) });
}

async function eventCount(store: Store): Promise<number> {
  return (await validateEvents(store.eventsRoot)).events.length;
}

async function deliveredEvents(store: Store) {
  const { events } = await validateEvents(store.eventsRoot);
  return events.filter(({ event }) => event.type === "WorkPackageDelivered").map(({ event }) => event.payload);
}

describe("delivering a work package", () => {
  it("records it delivered on any branch with the commit and local runs used, and the model shows it [TEST-456]", async () => {
    const store = await newStore();
    const git = async (...args: string[]) => (await execFileAsync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: store.root })).stdout.trim();
    await git("init", "--quiet", "-b", "main");
    await git("checkout", "--quiet", "-b", "feature");
    await finishWorkPackage(store);
    await git("add", ".");
    await git("commit", "--quiet", "-m", "Plans");
    const head = await git("rev-parse", "HEAD");

    const result = await deliverWorkPackage({ workPackageId: "WP-001", ...onLinux(store) });

    const evidence = { commit: head, runs: [{ run_id: "run-1", source: "local", platform: "linux", dirty: false }] };
    expect(result.evidence).toEqual(evidence);
    expect(await deliveredEvents(store)).toEqual([{ work_package_id: "WP-001", evidence }]);
    const file = (await readdir(path.join(store.modelRoot, "work-packages"))).find((name) => name.startsWith("WP-001"))!;
    const model = YAML.parse(await readFile(path.join(store.modelRoot, "work-packages", file), "utf8"));
    expect(model).toMatchObject({ id: "WP-001", status: "delivered", evidence });
  });

  it("refuses a work package with a deliverable that is not done, naming it [TEST-457]", async () => {
    const store = await newStore();
    await writeRun(store, "run-1", Date.now() - 3_600_000, { "TEST-001": "passed" });
    await setDeliverableStatus({ deliverableId: "DEL-001", status: "done", commit: null, ...onLinux(store) });
    await setDeliverableStatus({ deliverableId: "DEL-002", status: "in-progress", ...folders(store) });
    const before = await eventCount(store);

    await expect(deliverWorkPackage({ workPackageId: "WP-001", ...onLinux(store) })).rejects.toThrow(
      /^WP-001 cannot be delivered until every deliverable is done:\n- DEL-002 Docs: in progress$/,
    );
    expect(await eventCount(store)).toBe(before);
  });

  it("refuses a work package whose tests no longer all pass, naming each scenario [TEST-458]", async () => {
    const store = await newStore();
    await finishWorkPackage(store);

    await writeRun(store, "run-2", Date.now() - 1_800_000, { "TEST-001": "failed" });
    await expect(deliverWorkPackage({ workPackageId: "WP-001", ...onLinux(store) })).rejects.toThrow(
      "WP-001 cannot be delivered until local test runs show every test scenario under its criteria passing:\n- TEST-001 (AC-001) on linux: failed",
    );

    await writeRun(store, "run-3", Date.now() - 900_000, { "TEST-001": "passed" });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when saved, then it is kept with its date.", ...folders(store), testEventsDir: store.testEventsDir });
    await expect(deliverWorkPackage({ workPackageId: "WP-001", ...onLinux(store) })).rejects.toThrow("- TEST-001 (AC-001) on linux: needs a re-run");
    expect(await deliveredEvents(store)).toEqual([]);
  });

  it("refuses every change to a delivered work package and its deliverables [TEST-459]", async () => {
    const store = await newStore();
    await addWorkPackageLink("context", { workPackageId: "WP-001", linkedWorkPackageId: "WP-002", ...folders(store) });
    await finishWorkPackage(store);
    await deliverWorkPackage({ workPackageId: "WP-001", commit: null, ...onLinux(store) });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when saved, then it is kept with its date.", ...folders(store), testEventsDir: store.testEventsDir });
    const before = await eventCount(store);
    const f = folders(store);

    const attempts: Array<[string, () => Promise<unknown>]> = [
      ["status", () => setDeliverableStatus({ deliverableId: "DEL-002", status: "in-progress", ...f })],
      ["name", () => changeWorkPackage({ workPackageId: "WP-001", name: "Plans again", ...f })],
      ["brief", () => changeWorkPackage({ workPackageId: "WP-001", brief: "Build plans again.", ...f })],
      ["size", () => changeWorkPackage({ workPackageId: "WP-001", size: "small", ...f })],
      ["dependency added", () => addWorkPackageLink("dependency", { workPackageId: "WP-001", linkedWorkPackageId: "WP-002", ...f })],
      ["context removed", () => removeWorkPackageLink("context", { workPackageId: "WP-001", linkedWorkPackageId: "WP-002", ...f })],
      ["deliverable added", () => createDeliverable({ workPackageId: "WP-001", kind: "task", name: "More", description: "More docs.", doneWhen: "Written.", ...f })],
      ["deliverable changed", () => changeDeliverable({ deliverableId: "DEL-001", name: "Plan rules", ...f })],
      ["deliverable moved out", () => moveDeliverable({ deliverableId: "DEL-002", workPackageId: "WP-002", ...f })],
      ["deliverable moved in", () => moveDeliverable({ deliverableId: "DEL-003", workPackageId: "WP-001", ...f })],
      ["criterion added", () => addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-002", ...f })],
      ["criterion removed", () => removeDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...f })],
      ["criterion moved", () => moveDeliverableCriterion({ deliverableId: "DEL-003", acceptanceCriterionId: "AC-001", ...f })],
      ["criterion updated", () => updateDeliverableCriterion({ acceptanceCriterionId: "AC-001", reason: "Plans keep dates.", ...f })],
    ];
    for (const [change, attempt] of attempts) {
      await expect(attempt(), change).rejects.toThrow("WP-001 is delivered, so it and its deliverables cannot be changed.");
    }
    await expect(deliverWorkPackage({ workPackageId: "WP-001", ...onLinux(store) })).rejects.toThrow("Nothing would change: WP-001 is already delivered.");
    expect(await eventCount(store)).toBe(before);
  });

  it("lets other work packages depend on a delivered one and refer to it for context [TEST-461]", async () => {
    const store = await newStore();
    await finishWorkPackage(store);
    await deliverWorkPackage({ workPackageId: "WP-001", commit: null, ...onLinux(store) });

    await addWorkPackageLink("dependency", { workPackageId: "WP-002", linkedWorkPackageId: "WP-001", ...folders(store) });
    await addWorkPackageLink("context", { workPackageId: "WP-002", linkedWorkPackageId: "WP-001", ...folders(store) });

    const state = replayEvents((await validateEvents(store.eventsRoot)).events);
    expect(state.workPackages.get("WP-002")).toMatchObject({ dependsOn: ["WP-001"], context: ["WP-001"] });
  });

  it("lets a criterion in a delivered work package be added to a new deliverable [TEST-462]", async () => {
    const store = await newStore();
    await finishWorkPackage(store);
    await deliverWorkPackage({ workPackageId: "WP-001", commit: null, ...onLinux(store) });

    await addDeliverableCriterion({ deliverableId: "DEL-003", acceptanceCriterionId: "AC-001", ...folders(store) });

    const validation = await validateEvents(store.eventsRoot);
    expect(validation.errors).toEqual([]);
    const state = replayEvents(validation.events);
    expect(state.deliverables.get("DEL-003")!.criteria.map((criterion) => criterion.acceptanceCriterionId)).toEqual(["AC-001"]);
    expect(state.deliverables.get("DEL-001")!.criteria.map((criterion) => criterion.acceptanceCriterionId)).toEqual(["AC-001"]);
    // It can then be moved on from the new deliverable, which is the one unfinished.
    await createDeliverable({ workPackageId: "WP-002", kind: "criteria", name: "More criteria", description: "More.", ...folders(store) });
    await moveDeliverableCriterion({ deliverableId: "DEL-004", acceptanceCriterionId: "AC-001", ...folders(store) });
    expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
  });
});

describe("reconciling with a delivered work package", () => {
  it("reports adding a deliverable to, or changing a deliverable of, a work package delivered on main as a rule conflict [TEST-460]", async () => {
    for (const change of ["add", "change"] as const) {
      const root = await mkdtemp(path.join(os.tmpdir(), "reconcile-delivered-"));
      roots.push(root);
      const repo = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
      const git = async (...args: string[]) => (await execFileAsync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root })).stdout.trim();
      await git("init", "--quiet", "-b", "main");
      let minute = 0;
      const at = () => `2026-06-01T09:${String(minute++).padStart(2, "0")}:00.000Z`;
      await createProduct({ name: "Sample", description: "A product used as test data.", occurredAt: at(), ...repo });
      await createWorkPackage({ name: "Launch", brief: "Launch it.", occurredAt: at(), ...repo });
      await createDeliverable({ workPackageId: "WP-001", kind: "owner_action", name: "Announce", description: "Tell users.", doneWhen: "Told.", occurredAt: at(), ...repo });
      await setDeliverableStatus({ deliverableId: "DEL-001", status: "done", commit: null, occurredAt: at(), ...repo });
      await git("add", ".");
      await git("commit", "--quiet", "-m", "Planned");
      await git("branch", "work");

      await deliverWorkPackage({ workPackageId: "WP-001", commit: null, occurredAt: "2026-06-02T09:00:00.000Z", ...repo });
      await git("add", ".");
      await git("commit", "--quiet", "-m", "Delivered");
      await git("checkout", "--quiet", "work");
      const onWork = { occurredAt: "2026-06-03T09:00:00.000Z", ...repo };
      if (change === "add") {
        await createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Write docs.", doneWhen: "Written.", ...onWork });
      } else {
        await changeDeliverable({ deliverableId: "DEL-001", description: "Tell every user.", ...onWork });
      }

      const report = await reconcileEvents({ baseBranch: "main", eventsRoot: repo.eventsRoot, cwd: root });

      expect(report.status, change).toBe("conflicts");
      expect(report.conflicts, change).toEqual([
        expect.objectContaining({ entity_type: "work_package", entity_id: "WP-001", rule: "WP-001 is delivered, so it and its deliverables cannot be changed." }),
      ]);
    }
  });
});

describe("statuses in the model", () => {
  it("shows each work package's and deliverable's status, reason and evidence in the model files [TEST-468]", async () => {
    const store = await newStore();
    const f = folders(store);
    const commit = "c".repeat(40);
    await finishWorkPackage(store);
    await deliverWorkPackage({ workPackageId: "WP-001", commit, ...onLinux(store) });
    await setDeliverableStatus({ deliverableId: "DEL-003", status: "in-progress", reason: "Criteria still to be chosen.", ...f });
    await createWorkPackage({ name: "Release", brief: "Release plans.", ...f });
    await createDeliverable({ workPackageId: "WP-003", kind: "owner_action", name: "Announce", description: "Tell users.", doneWhen: "Told.", ...f });
    await setDeliverableStatus({ deliverableId: "DEL-004", status: "done", commit, ...f });
    await createWorkPackage({ name: "Later", brief: "Later work.", ...f });
    await createDeliverable({ workPackageId: "WP-004", kind: "task", name: "Plan it", description: "Plan the later work.", doneWhen: "Planned.", ...f });
    await createDeliverable({ workPackageId: "WP-004", kind: "task", name: "Old idea", description: "Not wanted.", doneWhen: "Never.", ...f });
    await deprecateDeliverable({ deliverableId: "DEL-006", reason: "Dropped.", ...f });

    const model = async (id: string) => {
      const file = (await readdir(path.join(store.modelRoot, "work-packages"))).find((name) => name.startsWith(id))!;
      return YAML.parse(await readFile(path.join(store.modelRoot, "work-packages", file), "utf8"));
    };
    const run = { run_id: "run-1", source: "local", platform: "linux", dirty: false };

    const delivered = await model("WP-001");
    expect(delivered).toMatchObject({ status: "delivered", evidence: { commit, runs: [run] } });
    expect(delivered.deliverables.map((deliverable: Record<string, unknown>) => [deliverable.id, deliverable.status, deliverable.evidence])).toEqual([
      ["DEL-001", "done", { runs: [run] }],
      // Done without a known commit or test runs: the evidence is empty.
      ["DEL-002", "done", {}],
    ]);
    const inProgress = await model("WP-002");
    expect(inProgress).toMatchObject({ status: "in_progress", deliverables: [{ id: "DEL-003", status: "in_progress", status_reason: "Criteria still to be chosen." }] });
    expect(inProgress.evidence).toBeUndefined();
    expect(await model("WP-003")).toMatchObject({ status: "done", deliverables: [{ id: "DEL-004", status: "done", evidence: { commit } }] });
    expect(await model("WP-004")).toMatchObject({
      status: "not_started",
      deliverables: [
        { id: "DEL-005", status: "not_started" },
        { id: "DEL-006", status: "not_started", deprecated: true, deprecated_reason: "Dropped." },
      ],
    });
  });
});