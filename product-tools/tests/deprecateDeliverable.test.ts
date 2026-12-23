import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
import { createWorkPackage } from "../src/commands/workPackages.js";
import { replayEvents } from "../src/projection/replay.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string };

const folders = (store: Store) => ({ eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

/**
 * A store with AC-001 and AC-002, each with a test scenario; WP-001 holding
 * DEL-001, a criteria deliverable with AC-001, and DEL-002, a task; and WP-002
 * holding DEL-003, an empty criteria deliverable.
 */
async function newStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "deprecate-deliverable-"));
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

async function workPackageFile(store: Store, id: string) {
  const file = (await readdir(path.join(store.modelRoot, "work-packages"))).find((name) => name.startsWith(id))!;
  return YAML.parse(await readFile(path.join(store.modelRoot, "work-packages", file), "utf8"));
}

async function current(store: Store) {
  const validation = await validateEvents(store.eventsRoot);
  return { validation, state: replayEvents(validation.events) };
}

describe("deprecating a deliverable", () => {
  it("keeps a deprecated deliverable in its work package, the model and its history [TEST-463]", async () => {
    const store = await newStore();
    const before = (await current(store)).validation.events.length;

    const result = await deprecateDeliverable({ deliverableId: "DEL-002", reason: "The docs are written elsewhere.", ...folders(store) });

    const { validation, state } = await current(store);
    expect(validation.events).toHaveLength(before + 1);
    expect(validation.events.at(-1)!.event).toMatchObject({ id: result.eventId, type: "DeliverableDeprecated", payload: { deliverable_id: "DEL-002", reason: "The docs are written elsewhere." } });
    expect(state.workPackages.get("WP-001")!.deliverableIds).toEqual(["DEL-001", "DEL-002"]);
    expect(state.entityRevisions.deliverable.get("DEL-002")).toMatchObject({ revision: 2, lastEventId: result.eventId });
    const model = await workPackageFile(store, "WP-001");
    expect(model.deliverables.find((deliverable: { id: string }) => deliverable.id === "DEL-002")).toMatchObject({
      id: "DEL-002",
      name: "Docs",
      deprecated: true,
      deprecated_reason: "The docs are written elsewhere.",
      revision: 2,
    });
  });

  it("refuses every change to a deprecated deliverable, saying it is deprecated [TEST-464]", async () => {
    const store = await newStore();
    await deprecateDeliverable({ deliverableId: "DEL-001", reason: "Replaced by DEL-003.", ...folders(store) });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when saved, then it is kept with its date.", ...folders(store), testEventsDir: store.testEventsDir });
    const before = (await current(store)).validation.events.length;
    const f = folders(store);

    const attempts: Array<[string, () => Promise<unknown>]> = [
      ["changed", () => changeDeliverable({ deliverableId: "DEL-001", name: "Plan rules", ...f })],
      ["moved", () => moveDeliverable({ deliverableId: "DEL-001", workPackageId: "WP-002", ...f })],
      ["given a status", () => setDeliverableStatus({ deliverableId: "DEL-001", status: "in-progress", ...f })],
      ["deprecated again", () => deprecateDeliverable({ deliverableId: "DEL-001", reason: "Still not wanted.", ...f })],
      ["criterion added", () => addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-002", ...f })],
      ["criterion removed", () => removeDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...f })],
      ["criterion moved", () => moveDeliverableCriterion({ deliverableId: "DEL-003", acceptanceCriterionId: "AC-001", ...f })],
      ["criterion updated", () => updateDeliverableCriterion({ acceptanceCriterionId: "AC-001", reason: "Plans keep dates.", ...f })],
    ];
    for (const [change, attempt] of attempts) {
      await expect(attempt(), change).rejects.toThrow("DEL-001 is deprecated (Replaced by DEL-003.), so it cannot be changed.");
    }
    expect((await current(store)).validation.events).toHaveLength(before);
  });

  it("lets a deprecated deliverable's criterion be added to another deliverable [TEST-465]", async () => {
    const store = await newStore();
    await deprecateDeliverable({ deliverableId: "DEL-001", reason: "Replaced by DEL-003.", ...folders(store) });

    await addDeliverableCriterion({ deliverableId: "DEL-003", acceptanceCriterionId: "AC-001", ...folders(store) });

    const { validation, state } = await current(store);
    expect(validation.errors).toEqual([]);
    expect(state.deliverables.get("DEL-003")!.criteria.map((criterion) => criterion.acceptanceCriterionId)).toEqual(["AC-001"]);
    expect(state.deliverables.get("DEL-001")!.criteria.map((criterion) => criterion.acceptanceCriterionId)).toEqual(["AC-001"]);
  });

  it("leaves a deprecated deliverable out of its work package's status and out-of-date state [TEST-466]", async () => {
    const store = await newStore();
    await setDeliverableStatus({ deliverableId: "DEL-002", status: "done", commit: null, ...folders(store) });
    // DEL-001 is out of date before it is deprecated.
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when saved, then it is kept with its date.", ...folders(store), testEventsDir: store.testEventsDir });
    expect(await workPackageFile(store, "WP-001")).toMatchObject({ status: "in_progress", out_of_date: true });

    await deprecateDeliverable({ deliverableId: "DEL-001", reason: "Plans are out of scope.", ...folders(store) });
    await deprecateDeliverable({ deliverableId: "DEL-003", reason: "Lists are out of scope.", ...folders(store) });

    const model = await workPackageFile(store, "WP-001");
    expect(model).toMatchObject({ status: "done", out_of_date: false });
    expect(model.deliverables[0]).toMatchObject({ id: "DEL-001", out_of_date: true, deprecated: true });
    expect(await workPackageFile(store, "WP-002")).toMatchObject({ status: "not_started" });

    // The deprecated deliverable's criterion need not pass, so WP-001 can be delivered without test results.
    const delivered = await deliverWorkPackage({ workPackageId: "WP-001", commit: null, testEventsDir: store.testEventsDir, platform: "linux", ...folders(store) });
    expect(delivered.evidence).toEqual({});
    await expect(deliverWorkPackage({ workPackageId: "WP-002", commit: null, ...folders(store) })).rejects.toThrow(
      "WP-002 cannot be delivered: it has no deliverables that are not deprecated.",
    );
  });
});
