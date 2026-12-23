import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { executeCommand } from "../src/cli/args.js";
import { createDeliverableCommand } from "../src/cli/deliverableCommands.js";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import {
  addDeliverableCriterion,
  createDeliverable,
  moveDeliverable,
  moveDeliverableCriterion,
  removeDeliverableCriterion,
} from "../src/commands/deliverables.js";
import { deprecateAcceptanceCriterion } from "../src/commands/deprecateEntity.js";
import { createWorkPackage, addWorkPackageLink } from "../src/commands/workPackages.js";
import { projectModel } from "../src/projection/projectModel.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

type Store = { eventsRoot: string; modelRoot: string };

const CRITERION_1 = "Given a plan, when it is saved, then it can be read back.";
const CRITERION_2 = "Given a plan, when it is shared, then others can read it.";

/** A product with AC-001 and AC-002 under REQ-001, and two work packages, WP-001 and WP-002. */
async function newStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "deliverables-"));
  tempDirs.push(root);
  const store = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  await createProduct({ name: "Sample", description: "A product used as test data.", ...store });
  await createCapability({ name: "Plan work", description: "Planning.", ...store });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "Write plans",
    description: "Lets users write plans.",
    requirementDescription: "The system shall keep plans.",
    acceptanceCriterionTexts: [CRITERION_1, CRITERION_2],
    ...store,
  });
  await createWorkPackage({ name: "First", brief: "Build the first part.", ...store });
  await createWorkPackage({ name: "Second", brief: "Build the second part.", ...store });
  return store;
}

async function eventFiles(store: Store): Promise<string[]> {
  return (await readdir(store.eventsRoot, { recursive: true })).filter((file) => file.endsWith(".yaml")).sort();
}

/** A generated model file, parsed: a work package by id prefix, or an acceptance criterion. */
async function modelFile(store: Store, folder: "work-packages" | "acceptance-criteria", id: string): Promise<Record<string, any>> {
  const file = (await readdir(path.join(store.modelRoot, folder))).find((name) => name === `${id}.yaml` || name.startsWith(`${id}-`));
  expect(file, `${id} has no model file`).toBeDefined();
  return YAML.parse(await readFile(path.join(store.modelRoot, folder, file!), "utf8"));
}

async function deliverablesOf(store: Store, workPackageId: string): Promise<Array<Record<string, any>>> {
  return (await modelFile(store, "work-packages", workPackageId)).deliverables;
}

const criteriaDeliverable = (store: Store, workPackageId = "WP-001", name = "Plans") =>
  createDeliverable({ workPackageId, kind: "criteria", name, description: `Criteria for ${name}.`, ...store });

describe("deliverables", () => {
  it("adds a criteria deliverable to a work package with the next DEL- id and one DeliverableAdded event [TEST-394]", async () => {
    const store = await newStore();
    const before = await eventFiles(store);

    const result = await criteriaDeliverable(store);

    expect(result).toMatchObject({ deliverableId: "DEL-001", workPackageId: "WP-001" });
    const added = (await eventFiles(store)).filter((file) => !before.includes(file));
    expect(added).toHaveLength(1);
    expect(YAML.parse(await readFile(path.join(store.eventsRoot, added[0]), "utf8"))).toMatchObject({
      type: "DeliverableAdded",
      payload: { deliverable_id: "DEL-001", work_package_id: "WP-001", kind: "criteria", name: "Plans", description: "Criteria for Plans." },
    });
    const workPackage = await modelFile(store, "work-packages", "WP-001");
    expect(workPackage.deliverables).toEqual([
      { id: "DEL-001", kind: "criteria", name: "Plans", description: "Criteria for Plans.", status: "not_started", revision: 1, last_event_id: result.eventId, out_of_date: false, criteria: [] },
    ]);
    // Adding a deliverable leaves the work package's own revision alone.
    expect(workPackage.revision).toBe(1);
  });

  it("refuses a task or an owner action that does not say what done means [TEST-395]", async () => {
    const store = await newStore();
    const before = await eventFiles(store);
    const folders = ["--events-root", store.eventsRoot, "--model-root", store.modelRoot];

    let err = "";
    const io = { out: () => undefined, err: (text: string) => (err += text) };
    expect(await executeCommand(createDeliverableCommand, ["--work-package", "WP-001", "--kind", "task", "--name", "Docs", "--description", "Update the docs.", ...folders], io)).toBe(1);
    expect(err).toContain("A task must say what done means: give --done-when.");
    expect(await executeCommand(createDeliverableCommand, ["--work-package", "WP-001", "--kind", "owner-action", "--name", "Approve", "--description", "Approve the wording.", ...folders], io)).toBe(1);
    expect(err).toContain("An owner action must say what done means: give --done-when.");
    expect(await eventFiles(store)).toEqual(before);

    const task = await createDeliverable({ workPackageId: "WP-001", kind: "owner-action", name: "Approve", description: "Approve the wording.", doneWhen: "The owner has approved it.", ...store });
    expect((await deliverablesOf(store, "WP-001"))[0]).toMatchObject({ id: task.deliverableId, kind: "owner_action", done_when: "The owner has approved it." });
    expect((await deliverablesOf(store, "WP-001"))[0]).not.toHaveProperty("criteria");
  });

  it("moves a deliverable with its criterion to another work package, keeping its id and contents [TEST-396]", async () => {
    const store = await newStore();
    await criteriaDeliverable(store);
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store });
    const [before] = await deliverablesOf(store, "WP-001");

    await moveDeliverable({ deliverableId: "DEL-001", workPackageId: "WP-002", ...store });

    expect(await deliverablesOf(store, "WP-001")).toEqual([]);
    const [after] = await deliverablesOf(store, "WP-002");
    const { revision: _r1, last_event_id: _e1, ...kept } = before;
    expect(after).toMatchObject(kept);
    expect(after.criteria).toEqual(before.criteria);
    await expect(moveDeliverable({ deliverableId: "DEL-001", workPackageId: "WP-002", ...store })).rejects.toThrow("Nothing would change: DEL-001 is already in WP-002");
  });

  it("records a criterion's current revision and text as its target, without changing the criterion [TEST-397]", async () => {
    const store = await newStore();
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: `${CRITERION_1} Twice.`, ...store });
    await criteriaDeliverable(store);
    const criterionBefore = await modelFile(store, "acceptance-criteria", "AC-001");

    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store });

    const [deliverable] = await deliverablesOf(store, "WP-001");
    expect(deliverable.criteria).toHaveLength(1);
    expect(deliverable.criteria[0]).toMatchObject({ acceptance_criterion_id: "AC-001", target: { revision: criterionBefore.revision, text: `${CRITERION_1} Twice.` } });
    expect(criterionBefore.revision).toBe(2);
    expect(await modelFile(store, "acceptance-criteria", "AC-001")).toEqual(criterionBefore);
  });

  it("records the starting point as unknown when no base branch is named and nothing was delivered [TEST-398]", async () => {
    const store = await newStore();
    await criteriaDeliverable(store);

    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-002", ...store });

    const [deliverable] = await deliverablesOf(store, "WP-001");
    expect(deliverable.criteria[0]).toEqual({
      acceptance_criterion_id: "AC-002",
      change: "unknown",
      out_of_date: false,
      starting: { source: "unknown" },
      target: { revision: 1, text: CRITERION_2 },
    });
  });

  it("shows a deprecated criterion as to be removed [TEST-399]", async () => {
    const store = await newStore();
    await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "Sharing is gone.", ...store });
    await criteriaDeliverable(store);

    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-002", ...store });

    const [deliverable] = await deliverablesOf(store, "WP-001");
    expect(deliverable.criteria[0]).toMatchObject({ change: "remove", target: { text: CRITERION_2, deprecated_reason: "Sharing is gone." } });
  });

  it("refuses to add a criterion to a task or an owner action [TEST-400]", async () => {
    const store = await newStore();
    await createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Update the docs.", doneWhen: "The README is updated.", ...store });
    await createDeliverable({ workPackageId: "WP-001", kind: "owner_action", name: "Approve", description: "Approve it.", doneWhen: "Approved.", ...store });
    const before = await eventFiles(store);

    await expect(addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store }))
      .rejects.toThrow("DEL-001 is a task, not a criteria deliverable, so acceptance criteria cannot be added to it.");
    await expect(addDeliverableCriterion({ deliverableId: "DEL-002", acceptanceCriterionId: "AC-001", ...store }))
      .rejects.toThrow("DEL-002 is an owner action, not a criteria deliverable, so acceptance criteria cannot be added to it.");
    expect(await eventFiles(store)).toEqual(before);
  });

  it("refuses a criterion already in another deliverable, naming it [TEST-401]", async () => {
    const store = await newStore();
    await criteriaDeliverable(store, "WP-001", "First criteria");
    await criteriaDeliverable(store, "WP-002", "Second criteria");
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store });
    const before = await eventFiles(store);

    await expect(addDeliverableCriterion({ deliverableId: "DEL-002", acceptanceCriterionId: "AC-001", ...store }))
      .rejects.toThrow("Acceptance criterion AC-001 is already in deliverable DEL-001, in WP-001.");
    expect(await eventFiles(store)).toEqual(before);
  });

  it("moves a criterion to another deliverable with the revision and text recorded when it was added [TEST-402]", async () => {
    const store = await newStore();
    await criteriaDeliverable(store, "WP-001", "First criteria");
    await criteriaDeliverable(store, "WP-002", "Second criteria");
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store });
    const [recorded] = (await deliverablesOf(store, "WP-001"))[0].criteria;
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when it is saved, then it is kept.", ...store });

    const result = await moveDeliverableCriterion({ deliverableId: "DEL-002", acceptanceCriterionId: "AC-001", ...store });

    expect(result.fromDeliverableId).toBe("DEL-001");
    expect((await deliverablesOf(store, "WP-001"))[0].criteria).toEqual([]);
    // It keeps what was recorded, and is now out of date because the criterion has changed since.
    expect((await deliverablesOf(store, "WP-002"))[0].criteria).toEqual([{ ...recorded, out_of_date: true }]);
    expect(recorded.target).toEqual({ revision: 1, text: CRITERION_1 });
  });

  it("removes a criterion from a deliverable so it can be added to another [TEST-403]", async () => {
    const store = await newStore();
    await criteriaDeliverable(store, "WP-001", "First criteria");
    await criteriaDeliverable(store, "WP-002", "Second criteria");
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store });

    await removeDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store });
    expect((await deliverablesOf(store, "WP-001"))[0].criteria).toEqual([]);

    await addDeliverableCriterion({ deliverableId: "DEL-002", acceptanceCriterionId: "AC-001", ...store });
    expect((await deliverablesOf(store, "WP-002"))[0].criteria.map((criterion: { acceptance_criterion_id: string }) => criterion.acceptance_criterion_id)).toEqual(["AC-001"]);
    await expect(removeDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store }))
      .rejects.toThrow("Nothing would change: DEL-001 does not contain AC-001");
    expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
  });

  it("writes one file for each work package, with its links, deliverables and their criteria [TEST-410]", async () => {
    const store = await newStore();
    await addWorkPackageLink("dependency", { workPackageId: "WP-002", linkedWorkPackageId: "WP-001", ...store });
    await addWorkPackageLink("context", { workPackageId: "WP-002", linkedWorkPackageId: "WP-001", ...store });
    await criteriaDeliverable(store, "WP-002", "Second criteria");
    await createDeliverable({ workPackageId: "WP-002", kind: "task", name: "Docs", description: "Update the docs.", doneWhen: "The README is updated.", ...store });
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-002", ...store });

    // Rebuilding from the events alone gives the same files.
    await rm(store.modelRoot, { recursive: true, force: true });
    await projectModel(store.eventsRoot, store.modelRoot);

    expect((await readdir(path.join(store.modelRoot, "work-packages"))).sort()).toEqual(["WP-001-first.yaml", "WP-002-second.yaml"]);
    expect(await modelFile(store, "work-packages", "WP-001")).toMatchObject({ depends_on: [], context: [], deliverables: [] });
    const second = await modelFile(store, "work-packages", "WP-002");
    expect(second).toMatchObject({ id: "WP-002", name: "Second", brief: "Build the second part.", depends_on: ["WP-001"], context: ["WP-001"], out_of_date: false });
    expect(second.deliverables.map((deliverable: { id: string; kind: string }) => [deliverable.id, deliverable.kind])).toEqual([["DEL-001", "criteria"], ["DEL-002", "task"]]);
    expect(second.deliverables[0].criteria).toEqual([
      { acceptance_criterion_id: "AC-002", change: "unknown", out_of_date: false, starting: { source: "unknown" }, target: { revision: 1, text: CRITERION_2 } },
    ]);
    expect(second.deliverables[1]).toMatchObject({ done_when: "The README is updated." });
  });

  it("refuses a kind that is not allowed, and done-when on a criteria deliverable", async () => {
    const store = await newStore();
    await expect(createDeliverable({ workPackageId: "WP-001", kind: "chore", name: "X", description: "X.", ...store }))
      .rejects.toThrow("Kind 'chore' is not allowed. Use one of: criteria, task, owner-action.");
    await expect(createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "X", description: "X.", doneWhen: "Never.", ...store }))
      .rejects.toThrow("A criteria deliverable is done when its criteria are, so it takes no --done-when.");
    await expect(createDeliverable({ workPackageId: "WP-009", kind: "criteria", name: "X", description: "X.", ...store }))
      .rejects.toThrow("Work package 'WP-009' does not exist");
  });

  it("rejects deliverable events, however written, that break the rules", async () => {
    const store = await newStore();
    await criteriaDeliverable(store, "WP-001", "First criteria");
    await createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Update the docs.", doneWhen: "Done.", ...store });
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...store });
    // Dated after the events the commands wrote, which are dated now.
    const folder = path.join(store.eventsRoot, "2099", "01", "01");
    await mkdir(folder, { recursive: true });
    const write = (number: number, type: string, payload: object) => writeFile(
      path.join(folder, `EVT-20990101-000${number}-x.yaml`),
      YAML.stringify({ id: `EVT-20990101-000${number}`, type, occurred_at: `2099-01-01T09:0${number}:00.000Z`, actor: { type: "human", id: "someone" }, payload }),
      "utf8",
    );
    const target = { revision: 1, text: CRITERION_1 };
    await write(1, "DeliverableCriterionAdded", { deliverable_id: "DEL-002", acceptance_criterion_id: "AC-002", starting: { source: "unknown" }, target });
    await write(2, "DeliverableAdded", { deliverable_id: "DEL-003", work_package_id: "WP-002", kind: "criteria", name: "More", description: "More." });
    await write(3, "DeliverableCriterionAdded", { deliverable_id: "DEL-003", acceptance_criterion_id: "AC-001", starting: { source: "unknown" }, target });
    await write(4, "DeliverableCriterionRemoved", { deliverable_id: "DEL-003", acceptance_criterion_id: "AC-002" });

    const messages = (await validateEvents(store.eventsRoot)).errors.map((error) => error.message);
    expect(messages).toEqual([
      "DeliverableCriterionAdded adds a criterion to deliverable 'DEL-002', which is not a criteria deliverable",
      "DeliverableCriterionAdded adds acceptance criterion 'AC-001', which is already in deliverable 'DEL-001'",
      "DeliverableCriterionRemoved: deliverable 'DEL-003' does not contain acceptance criterion 'AC-002'",
    ]);
  });
});
