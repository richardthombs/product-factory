import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { createAcceptanceCriterion } from "../src/commands/createAcceptanceCriterion.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import { addDeliverableCriterion, createDeliverable, updateDeliverableCriterion } from "../src/commands/deliverables.js";
import { deprecateAcceptanceCriterion } from "../src/commands/deprecateEntity.js";
import { createWorkPackage } from "../src/commands/workPackages.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string };

const ORIGINAL = "Given a plan, when it is saved, then it can be read back.";
const REWORDED = "Given a plan, when it is saved, then it can be read back unchanged.";

async function git(store: Store, ...args: string[]): Promise<string> {
  return (await execFileAsync("git", args, { cwd: store.root })).stdout.trim();
}

async function commit(store: Store, message: string): Promise<void> {
  await git(store, "add", ".");
  await git(store, "commit", "--quiet", "-m", message);
}

/** A Git repository whose main branch holds a product with AC-001 under REQ-001; with git false, a plain folder. */
async function newStore(options: { git: boolean }): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "criteria-current-"));
  tempDirs.push(root);
  const store = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  const folders = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
  if (options.git) {
    await git(store, "init", "--quiet", "-b", "main");
    await git(store, "config", "user.name", "Test User");
    await git(store, "config", "user.email", "test@example.com");
  }
  await createProduct({ name: "Sample", description: "A product used as test data.", ...folders });
  await createCapability({ name: "Plan work", description: "Planning.", ...folders });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "Write plans",
    description: "Lets users write plans.",
    requirementDescription: "The system shall keep plans.",
    acceptanceCriterionTexts: [ORIGINAL],
    ...folders,
  });
  if (options.git) {
    await commit(store, "Accepted product");
  }
  return store;
}

const folders = (store: Store) => ({ eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

/** WP-001 with one criteria deliverable, DEL-001. */
async function planned(store: Store): Promise<void> {
  await createWorkPackage({ name: "Plans", brief: "Build plans.", ...folders(store) });
  await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "Plan criteria", description: "The criteria for plans.", ...folders(store) });
}

async function workPackageFile(store: Store): Promise<Record<string, any>> {
  const folder = path.join(store.modelRoot, "work-packages");
  const [file] = (await readdir(folder)).filter((name) => name.startsWith("WP-001-"));
  return YAML.parse(await readFile(path.join(folder, file), "utf8"));
}

async function plannedCriterion(store: Store, id: string): Promise<Record<string, any>> {
  const criteria = (await workPackageFile(store)).deliverables[0].criteria as Array<Record<string, any>>;
  return criteria.find((criterion) => criterion.acceptance_criterion_id === id)!;
}

async function eventFiles(store: Store): Promise<string[]> {
  return (await readdir(store.eventsRoot, { recursive: true })).filter((file) => file.endsWith(".yaml")).sort();
}

describe("where the work on a criterion starts from", () => {
  it("records the criterion as it was at the merge-base with the named base branch [TEST-404]", async () => {
    const store = await newStore({ git: true });
    await git(store, "checkout", "--quiet", "-b", "work");
    // main moves on after the work branch leaves it; the starting point must not see this.
    await git(store, "checkout", "--quiet", "main");
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "Given a plan, when it is saved, then main says something else.", ...folders(store) });
    await commit(store, "main moves on");
    await git(store, "checkout", "--quiet", "work");
    const mergeBase = await git(store, "merge-base", "main", "HEAD");

    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: REWORDED, ...folders(store) });
    await planned(store);
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", baseBranch: "main", ...folders(store) });

    expect(await plannedCriterion(store, "AC-001")).toEqual({
      acceptance_criterion_id: "AC-001",
      change: "change",
      out_of_date: false,
      starting: { source: "merge_base", base_branch: "main", commit: mergeBase, criterion: { revision: 1, text: ORIGINAL } },
      target: { revision: 2, text: REWORDED },
    });
  });

  it("records no starting point and shows a criterion as to be added when it did not exist at the merge-base [TEST-405]", async () => {
    const store = await newStore({ git: true });
    await git(store, "checkout", "--quiet", "-b", "work");
    await git(store, "checkout", "--quiet", "main");
    await createAcceptanceCriterion({ requirementId: "REQ-001", text: "Given a plan, when main adds this, then it is only on main.", ...folders(store) });
    await commit(store, "main gains a criterion");
    await git(store, "checkout", "--quiet", "work");

    // On the work branch the next criterion is AC-002 too; main's AC-002 is not in this working tree.
    await createAcceptanceCriterion({ requirementId: "REQ-001", text: "Given a plan, when it is shared, then others can read it.", ...folders(store) });
    await planned(store);
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-002", baseBranch: "main", ...folders(store) });

    const criterion = await plannedCriterion(store, "AC-002");
    expect(criterion.change).toBe("add");
    expect(criterion.starting).toEqual({ source: "merge_base", base_branch: "main", commit: await git(store, "merge-base", "main", "HEAD") });
    expect(criterion.starting).not.toHaveProperty("criterion");
  });

  it("shows no change when the criterion is the same at the merge-base, and refuses a base branch that cannot be found", async () => {
    const store = await newStore({ git: true });
    await git(store, "checkout", "--quiet", "-b", "work");
    await planned(store);

    await expect(addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", baseBranch: "nowhere", ...folders(store) }))
      .rejects.toThrow("Base branch 'nowhere' could not be resolved");
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", baseBranch: "main", ...folders(store) });
    expect((await plannedCriterion(store, "AC-001")).change).toBe("none");
  });
});

describe("keeping planned criteria current", () => {
  it("updates a criterion's target to its current revision and text, recording the reason [TEST-406]", async () => {
    const store = await newStore({ git: false });
    await planned(store);
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...folders(store) });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: REWORDED, ...folders(store) });

    const result = await updateDeliverableCriterion({ acceptanceCriterionId: "AC-001", reason: "The wording was clarified.", ...folders(store) });

    expect(result.deliverableId).toBe("DEL-001");
    expect(await plannedCriterion(store, "AC-001")).toEqual({
      acceptance_criterion_id: "AC-001",
      change: "unknown",
      out_of_date: false,
      starting: { source: "unknown" },
      target: { revision: 2, text: REWORDED },
    });
    const last = (await validateEvents(store.eventsRoot)).events.at(-1)!.event;
    expect(last).toMatchObject({ type: "DeliverableCriterionUpdated", payload: { deliverable_id: "DEL-001", acceptance_criterion_id: "AC-001", reason: "The wording was clarified." } });
  });

  it("refuses to update a criterion whose text and deprecation still match its target, even when its revision has moved on [TEST-407]", async () => {
    const store = await newStore({ git: false });
    await planned(store);
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...folders(store) });
    await createTest({ acceptanceCriterionId: "AC-001", description: "Save a plan and read it back.", ...folders(store) });
    const before = await eventFiles(store);

    await expect(updateDeliverableCriterion({ acceptanceCriterionId: "AC-001", reason: "Just in case.", ...folders(store) }))
      .rejects.toThrow("Nothing would change: the text and deprecation of AC-001 still match its target in DEL-001.");
    expect(await eventFiles(store)).toEqual(before);
  });

  it("shows a reworded criterion, its deliverable and its work package as out of date, but not for a new test scenario [TEST-408]", async () => {
    const store = await newStore({ git: false });
    await createAcceptanceCriterion({ requirementId: "REQ-001", text: "Given a plan, when it is shared, then others can read it.", ...folders(store) });
    await planned(store);
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", ...folders(store) });
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-002", ...folders(store) });

    await createTest({ acceptanceCriterionId: "AC-002", description: "Share a plan; another user reads it.", ...folders(store) });
    expect((await workPackageFile(store)).out_of_date).toBe(false);

    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: REWORDED, ...folders(store) });

    const workPackage = await workPackageFile(store);
    expect(workPackage.out_of_date).toBe(true);
    expect(workPackage.deliverables[0].out_of_date).toBe(true);
    expect((await plannedCriterion(store, "AC-001")).out_of_date).toBe(true);
    expect((await plannedCriterion(store, "AC-002")).out_of_date).toBe(false);
  });

  it("shows a criterion deprecated after it was planned as to be changed, its deliverable and its work package as out of date [TEST-409]", async () => {
    const store = await newStore({ git: true });
    await git(store, "checkout", "--quiet", "-b", "work");
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: REWORDED, ...folders(store) });
    await planned(store);
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", baseBranch: "main", ...folders(store) });
    expect(await plannedCriterion(store, "AC-001")).toMatchObject({ change: "change", out_of_date: false });

    await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-001", reason: "Plans are no longer saved.", ...folders(store) });

    const workPackage = await workPackageFile(store);
    expect(workPackage.out_of_date).toBe(true);
    expect(workPackage.deliverables[0].out_of_date).toBe(true);
    expect(await plannedCriterion(store, "AC-001")).toMatchObject({ change: "change", out_of_date: true });

    // Brought up to date, it is to be removed instead.
    await updateDeliverableCriterion({ acceptanceCriterionId: "AC-001", reason: "The criterion was dropped.", ...folders(store) });
    expect(await plannedCriterion(store, "AC-001")).toMatchObject({ change: "remove", out_of_date: false, target: { deprecated_reason: "Plans are no longer saved." } });
  });
});
