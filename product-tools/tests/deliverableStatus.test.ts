import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { executeCommand } from "../src/cli/args.js";
import { setDeliverableStatusCommand } from "../src/cli/deliverableCommands.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { addDeliverableCriterion, createDeliverable } from "../src/commands/deliverables.js";
import { setDeliverableStatus } from "../src/commands/deliverableStatus.js";
import { createWorkPackage } from "../src/commands/workPackages.js";
import { workPackageStatus } from "../src/domain/workPackages.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const execFileAsync = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string };

/**
 * A store with AC-001, and WP-001 holding DEL-001 (criteria, with AC-001),
 * DEL-002 (task) and DEL-003 (owner action); WP-002 has no deliverables.
 */
async function newStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "deliverable-status-"));
  roots.push(root);
  const store = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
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
  await createWorkPackage({ name: "First", brief: "Build the first part.", ...folders });
  await createWorkPackage({ name: "Second", brief: "Build the second part.", ...folders });
  await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "Behaviour", description: "What it does.", ...folders });
  await createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Describe it.", doneWhen: "The README describes it.", ...folders });
  await createDeliverable({ workPackageId: "WP-001", kind: "owner-action", name: "Review", description: "Look at it.", doneWhen: "The owner says it is fine.", ...folders });
  await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...folders });
  return store;
}

const folders = (store: Store) => ({ eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

async function workPackageFile(store: Store, id: string) {
  const folder = path.join(store.modelRoot, "work-packages");
  const name = (await readdir(folder)).find((file) => file.startsWith(`${id}-`))!;
  return YAML.parse(await readFile(path.join(folder, name), "utf8"));
}

async function deliverableInModel(store: Store, workPackageId: string, deliverableId: string) {
  return (await workPackageFile(store, workPackageId)).deliverables.find((deliverable: { id: string }) => deliverable.id === deliverableId);
}

async function statusEvents(store: Store) {
  const { events } = await validateEvents(store.eventsRoot);
  return events.filter(({ event }) => event.type === "DeliverableStatusChanged").map(({ event }) => event.payload);
}

describe("deliverable statuses", () => {
  it("starts every deliverable as not started [TEST-434]", async () => {
    const store = await newStore();

    for (const id of ["DEL-001", "DEL-002", "DEL-003"]) {
      expect(await deliverableInModel(store, "WP-001", id)).toMatchObject({ status: "not_started" });
    }
  });

  it("sets a status in either direction, one event each, recording any reason [TEST-435]", async () => {
    const store = await newStore();

    await setDeliverableStatus({ deliverableId: "DEL-002", status: "in-progress", commit: null, ...folders(store) });
    await setDeliverableStatus({ deliverableId: "DEL-002", status: "done", commit: null, ...folders(store) });
    expect(await deliverableInModel(store, "WP-001", "DEL-002")).toMatchObject({ status: "done" });
    await setDeliverableStatus({ deliverableId: "DEL-002", status: "in_progress", reason: "The README misses the new option.", ...folders(store) });

    expect(await statusEvents(store)).toEqual([
      { deliverable_id: "DEL-002", status: "in_progress" },
      { deliverable_id: "DEL-002", status: "done", evidence: {} },
      { deliverable_id: "DEL-002", status: "in_progress", reason: "The README misses the new option." },
    ]);
    const shown = await deliverableInModel(store, "WP-001", "DEL-002");
    expect(shown).toMatchObject({ status: "in_progress", status_reason: "The README misses the new option." });
    expect(shown.evidence).toBeUndefined();
  });

  it("refuses the status a deliverable already has, writing no event [TEST-436]", async () => {
    const store = await newStore();
    const run = async (argv: string[]) => {
      let err = "";
      const code = await executeCommand(setDeliverableStatusCommand, [...argv, "--events-root", store.eventsRoot, "--model-root", store.modelRoot], { out: () => undefined, err: (text) => (err += text) });
      return { code, err };
    };

    const fresh = await run(["--deliverable", "DEL-002", "--status", "not-started"]);
    expect(fresh.code).toBe(1);
    expect(fresh.err).toContain("Nothing would change: DEL-002 is already not started.");

    await setDeliverableStatus({ deliverableId: "DEL-002", status: "in-progress", ...folders(store) });
    const again = await run(["--deliverable", "DEL-002", "--status", "in-progress"]);
    expect(again.err).toContain("Nothing would change: DEL-002 is already in progress.");

    expect(await statusEvents(store)).toHaveLength(1);
  });

  it("sets a task and an owner action to done without test results, recording the current commit [TEST-437]", async () => {
    const store = await newStore();
    const git = (...args: string[]) => execFileAsync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: store.root });
    await git("init", "--quiet");
    await git("add", ".");
    await git("commit", "--quiet", "-m", "Planned");
    const head = (await git("rev-parse", "HEAD")).stdout.trim();

    const task = await setDeliverableStatus({ deliverableId: "DEL-002", status: "done", ...folders(store) });
    const ownerAction = await setDeliverableStatus({ deliverableId: "DEL-003", status: "done", ...folders(store) });

    expect(task.evidence).toEqual({ commit: head });
    expect(ownerAction.evidence).toEqual({ commit: head });
    expect(await deliverableInModel(store, "WP-001", "DEL-003")).toMatchObject({ status: "done", evidence: { commit: head } });
    // A criteria deliverable needs its tests to pass first; AC-001 has none.
    await expect(setDeliverableStatus({ deliverableId: "DEL-001", status: "done", ...folders(store) })).rejects.toThrow("- AC-001 has no test scenario");
  });
});

describe("work package statuses", () => {
  it("is not started with no deliverables, or when every deliverable is not started [TEST-438]", async () => {
    expect(workPackageStatus([])).toBe("not_started");
    expect(workPackageStatus([{ status: "not_started" }, { status: "not_started" }])).toBe("not_started");

    const store = await newStore();
    expect(await workPackageFile(store, "WP-001")).toMatchObject({ status: "not_started" });
    expect(await workPackageFile(store, "WP-002")).toMatchObject({ status: "not_started" });
  });

  it("is in progress when some deliverable is in progress or done, but not all are done [TEST-439]", async () => {
    expect(workPackageStatus([{ status: "in_progress" }, { status: "not_started" }])).toBe("in_progress");
    expect(workPackageStatus([{ status: "done" }, { status: "not_started" }])).toBe("in_progress");

    const store = await newStore();
    await setDeliverableStatus({ deliverableId: "DEL-002", status: "done", commit: null, ...folders(store) });
    expect(await workPackageFile(store, "WP-001")).toMatchObject({ status: "in_progress" });
  });

  it("is done when every deliverable is done [TEST-440]", async () => {
    expect(workPackageStatus([{ status: "done" }, { status: "done" }])).toBe("done");

    const store = await newStore();
    await createDeliverable({ workPackageId: "WP-002", kind: "task", name: "Tidy", description: "Tidy up.", doneWhen: "Tidied.", ...folders(store) });
    await setDeliverableStatus({ deliverableId: "DEL-004", status: "done", commit: null, ...folders(store) });
    expect(await workPackageFile(store, "WP-002")).toMatchObject({ status: "done" });
  });
});
