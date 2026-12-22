import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { addDeliverableCriterion, changeDeliverable, createDeliverable } from "../src/commands/deliverables.js";
import { addWorkPackageLink, changeWorkPackage, createWorkPackage } from "../src/commands/workPackages.js";
import { reconcileEvents } from "../src/reconciliation/reconcileEvents.js";
import { renderReconciliationDocument } from "../src/reconciliation/renderReconciliation.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

type Repo = { root: string; eventsRoot: string; modelRoot: string };

async function git(repo: Repo, ...args: string[]): Promise<string> {
  return (await execFileAsync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo.root })).stdout.trim();
}

async function commit(repo: Repo, message: string): Promise<void> {
  await git(repo, "add", ".");
  await git(repo, "commit", "--quiet", "-m", message);
}

/**
 * A repository whose main branch holds AC-001, and WP-001 and WP-002, each with
 * a criteria deliverable, DEL-001 and DEL-002. A work branch then leaves main.
 * Events on main after that are dated 2 June and on the work branch 3 June, so
 * their ids never clash.
 */
async function newRepo(): Promise<Repo> {
  const root = await mkdtemp(path.join(os.tmpdir(), "reconcile-work-packages-"));
  tempDirs.push(root);
  const repo = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  const folders = { eventsRoot: repo.eventsRoot, modelRoot: repo.modelRoot };
  await git(repo, "init", "--quiet", "-b", "main");
  let minute = 0;
  const at = () => `2026-06-01T09:${String(minute++).padStart(2, "0")}:00.000Z`;
  await createProduct({ name: "Sample", description: "A product used as test data.", occurredAt: at(), ...folders });
  await createCapability({ name: "Plan work", description: "Planning.", occurredAt: at(), ...folders });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "Write plans",
    description: "Lets users write plans.",
    requirementDescription: "The system shall keep plans.",
    acceptanceCriterionTexts: ["Given a plan, when it is saved, then it can be read back."],
    occurredAt: at(),
    ...folders,
  });
  await createWorkPackage({ name: "First", brief: "Build the first part.", occurredAt: at(), ...folders });
  await createWorkPackage({ name: "Second", brief: "Build the second part.", occurredAt: at(), ...folders });
  await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "First criteria", description: "The first part's criteria.", occurredAt: at(), ...folders });
  await createDeliverable({ workPackageId: "WP-002", kind: "criteria", name: "Second criteria", description: "The second part's criteria.", occurredAt: at(), ...folders });
  await commit(repo, "Accepted plan");
  await git(repo, "branch", "work");
  return repo;
}

const folders = (repo: Repo) => ({ eventsRoot: repo.eventsRoot, modelRoot: repo.modelRoot });
const onMain = "2026-06-02T09:00:00.000Z";
const onWork = "2026-06-03T09:00:00.000Z";

/** Runs changes on main and commits them, then changes on the work branch, then reconciles the work branch with main. */
async function reconcileAfter(repo: Repo, mainChanges: () => Promise<unknown>, workChanges: () => Promise<unknown>) {
  await mainChanges();
  await commit(repo, "main moves on");
  await git(repo, "checkout", "--quiet", "work");
  await workChanges();
  return reconcileEvents({ baseBranch: "main", eventsRoot: repo.eventsRoot, cwd: repo.root });
}

describe("reconciling work package events", () => {
  it("reports a criterion added to a deliverable on the branch and to another on main, naming both [TEST-413]", async () => {
    const repo = await newRepo();

    const report = await reconcileAfter(
      repo,
      () => addDeliverableCriterion({ deliverableId: "DEL-002", acceptanceCriterionId: "AC-001", occurredAt: onMain, ...folders(repo) }),
      () => addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", occurredAt: onWork, ...folders(repo) }),
    );

    expect(report.status).toBe("conflicts");
    expect(report.next_action).toBe("manual_reconcile_required");
    expect(report.conflicts).toEqual([
      expect.objectContaining({
        event_type: "DeliverableCriterionAdded",
        entity_type: "acceptance_criterion",
        entity_id: "AC-001",
        rule: "Acceptance criterion AC-001 is already in deliverable DEL-002, so it cannot also be added to deliverable DEL-001: a criterion can be in only one unfinished deliverable.",
      }),
    ]);
    expect(renderReconciliationDocument(report)).toContain("- Rule broken: Acceptance criterion AC-001 is already in deliverable DEL-002");
  });

  it("reports a work package, and a deliverable, changed on both the branch and main [TEST-414]", async () => {
    const workPackageRepo = await newRepo();
    const workPackageReport = await reconcileAfter(
      workPackageRepo,
      () => changeWorkPackage({ workPackageId: "WP-001", brief: "Build the first part, as main sees it.", occurredAt: onMain, ...folders(workPackageRepo) }),
      () => changeWorkPackage({ workPackageId: "WP-001", size: "small", occurredAt: onWork, ...folders(workPackageRepo) }),
    );
    expect(workPackageReport.status).toBe("conflicts");
    expect(workPackageReport.conflicts).toEqual([
      expect.objectContaining({ event_type: "WorkPackageChanged", entity_type: "work_package", entity_id: "WP-001", expected_revision: 1, actual_revision: 2 }),
    ]);

    const deliverableRepo = await newRepo();
    const deliverableReport = await reconcileAfter(
      deliverableRepo,
      () => changeDeliverable({ deliverableId: "DEL-001", name: "First part's criteria", occurredAt: onMain, ...folders(deliverableRepo) }),
      () => changeDeliverable({ deliverableId: "DEL-001", description: "What the first part must do.", occurredAt: onWork, ...folders(deliverableRepo) }),
    );
    expect(deliverableReport.status).toBe("conflicts");
    expect(deliverableReport.conflicts).toEqual([
      expect.objectContaining({ event_type: "DeliverableChanged", entity_type: "deliverable", entity_id: "DEL-001", expected_revision: 1, actual_revision: 2 }),
    ]);
  });

  it("reports a dependency that makes a loop with one added on main, and leaves unrelated planning on both sides clean", async () => {
    const repo = await newRepo();
    const loop = await reconcileAfter(
      repo,
      () => addWorkPackageLink("dependency", { workPackageId: "WP-001", linkedWorkPackageId: "WP-002", occurredAt: onMain, ...folders(repo) }),
      () => addWorkPackageLink("dependency", { workPackageId: "WP-002", linkedWorkPackageId: "WP-001", occurredAt: onWork, ...folders(repo) }),
    );
    expect(loop.conflicts).toEqual([
      expect.objectContaining({ entity_type: "work_package", entity_id: "WP-002", rule: "Making WP-002 depend on WP-001 would make a loop of dependencies: WP-002 → WP-001 → WP-002." }),
    ]);

    const clean = await newRepo();
    const report = await reconcileAfter(
      clean,
      () => createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Update the docs.", doneWhen: "Done.", occurredAt: onMain, ...folders(clean) }),
      () => addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", occurredAt: onWork, ...folders(clean) }),
    );
    expect(report.status).toBe("clean");
  });
});
