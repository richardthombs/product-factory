// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeAcceptanceCriterion } from "../../product-tools/src/commands/changeAcceptanceCriterion.js";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { createTest } from "../../product-tools/src/commands/createTest.js";
import { deprecateFeature } from "../../product-tools/src/commands/deprecateFeature.js";
import { deprecateAcceptanceCriterion } from "../../product-tools/src/commands/deprecateEntity.js";
import { changeFeature } from "../../product-tools/src/commands/changeFeature.js";
import { moveTest } from "../../product-tools/src/commands/moveTest.js";
import { setCapabilityStatus } from "../../product-tools/src/commands/setCapabilityStatus.js";
import { deliverWorkPackage } from "../../product-tools/src/commands/deliverWorkPackage.js";
import { setDeliverableStatus } from "../../product-tools/src/commands/deliverableStatus.js";
import {
  addDeliverableCriterion,
  changeDeliverable,
  createDeliverable,
  deprecateDeliverable,
  moveDeliverable,
  removeDeliverableCriterion,
} from "../../product-tools/src/commands/deliverables.js";
import { addWorkPackageLink, changeWorkPackage, createWorkPackage } from "../../product-tools/src/commands/workPackages.js";
import { createFeatureWithRequirement, createRequirementWithCriteria } from "../../product-tools/tests/helpers/specify.js";
import type { ProjectionViewModel } from "../src/contract/projectionViewModel.js";
import { ProductModelView } from "../src/renderer/index.js";
import { loadProjection } from "../src/server/loadProjection.js";

const tempDirs: string[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

/** A temporary Git repository whose first branch is `initialBranch`, with the product and one capability committed. */
async function repository(initialBranch = "main") {
  const root = await mkdtemp(path.join(os.tmpdir(), "branch-delta-view-"));
  tempDirs.push(root);
  const common = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  const testEventsDir = path.join(root, "test-events");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet", `--initial-branch=${initialBranch}`);
  await createProduct({ ...common, name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "Plan", description: "Planning.", occurredAt: "2026-06-01T09:01:00.000Z" });
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "--quiet", "-m", message);
  };
  commit("product");
  const project = async (): Promise<ProjectionViewModel> => {
    const response = await loadProjection(common.eventsRoot, testEventsDir);
    if (response.status !== "ok") throw new Error(`expected a projection: ${JSON.stringify(response.errors)}`);
    return response.projection;
  };
  return { root, common, testEventsDir, git, commit, project };
}

/** Opens the branch delta view of a rendered projection, expanding every row of its tree unless told not to. */
function openDelta(projection: ProjectionViewModel, { expand = true } = {}): HTMLElement {
  render(<ProductModelView projection={projection} />);
  fireEvent.click(screen.getByRole("button", { name: /^Branch delta/ }));
  for (let collapsed = screen.queryAllByRole("button", { name: /^Expand / }); expand && collapsed.length > 0; collapsed = screen.queryAllByRole("button", { name: /^Expand / })) {
    collapsed.forEach((button) => fireEvent.click(button));
  }
  return document.querySelector<HTMLElement>(".pf-review")!;
}

/** Each entity on the delta page, indented by depth: its id, then its labels and any new status. */
function outline(page: HTMLElement): string[] {
  return [...page.querySelectorAll<HTMLElement>(".pf-delta__entity")].map((item) => {
    let depth = 0;
    for (let parent = item.parentElement; parent && parent !== page; parent = parent.parentElement) {
      if (parent.classList.contains("pf-delta__children")) depth += 1;
    }
    const labels = [...item.querySelector(":scope > .pf-delta__row .pf-delta__changes")!.children].map((badge) => badge.textContent);
    return `${"  ".repeat(depth)}${item.dataset.entityId}${labels.length > 0 ? ` ${labels.join(", ")}` : ""}`;
  });
}

describe("the branch delta view", () => {
  it("lists each entity the branch changed under its parents, labelled with how it changed [TEST-471]", async () => {
    const repo = await repository();
    const { common } = repo;
    await createCapability({ ...common, name: "Ship", description: "Shipping.", occurredAt: "2026-06-01T09:02:00.000Z" });
    const planned = await createFeatureWithRequirement({
      ...common, capabilityId: "CAP-001", name: "Plans", description: "Plans.", requirementDescription: "Plans are kept.",
      acceptanceCriterionTexts: ["Given a plan, when it is saved, then it is kept.", "Given a plan, when it is opened, then it is shown."],
      occurredAt: "2026-06-01T09:03:00.000Z",
    });
    await createTest({ ...common, acceptanceCriterionId: planned.acceptanceCriterionIds[0], description: "Save a plan.", occurredAt: "2026-06-01T09:04:00.000Z" });
    const shipped = await createFeature({ ...common, capabilityId: "CAP-002", name: "Old shipping", description: "Old.", occurredAt: "2026-06-01T09:05:00.000Z" });
    repo.commit("main");

    repo.git("checkout", "--quiet", "-b", "feature");
    await createRequirementWithCriteria({ ...common, featureId: planned.featureId, description: "Plans can be shared.", acceptanceCriterionTexts: ["Given a plan, when it is shared, then others see it."] });
    await changeAcceptanceCriterion({ ...common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: planned.acceptanceCriterionIds[1], text: "Given a saved plan, when it is opened, then it is shown." });
    await moveTest({ ...common, testId: "TEST-001", acceptanceCriterionId: planned.acceptanceCriterionIds[1] });
    await deprecateFeature({ ...common, featureId: shipped.featureId, reason: "Replaced." });
    await setCapabilityStatus({ ...common, capabilityId: "CAP-002", status: "scoped" });

    const page = openDelta(await repo.project());
    expect(screen.getByRole("button", { name: /^Branch delta/ }).textContent).toBe("Branch delta (6)");
    expect(outline(page)).toEqual([
      "CAP-001",
      "  FEAT-001",
      "    REQ-001",
      "      AC-001",
      "      AC-002 Changed",
      "        TEST-001 Moved",
      "    REQ-002 Added",
      "      AC-003 Added",
      "CAP-002 Status changed",
      "  FEAT-002 Deprecated",
    ]);
    const entity = (id: string) => page.querySelector<HTMLElement>(`[data-entity-id="${id}"]`)!;
    expect(entity("AC-001").classList.contains("pf-delta__entity--context")).toBe(true);
    expect(entity("AC-002").classList.contains("pf-delta__entity--context")).toBe(false);
    expect(entity("AC-003").querySelector(".pf-delta__title")!.textContent).toBe("Given a plan, when it is shared, then others see it.");
    expect(entity("TEST-001").querySelector(".pf-delta__title")!.textContent).toBe("Save a plan.");

    // A status change shows the new status, as the product model tree does.
    expect(entity("CAP-002").querySelector(":scope > .pf-tree__row .pf-node-status")!.textContent).toContain("Scoped");
  });

  it("says there are no changes when the branch has no product events since the merge-base [TEST-472]", async () => {
    const repo = await repository();
    repo.git("checkout", "--quiet", "-b", "feature");

    const page = openDelta(await repo.project());
    expect(screen.getByRole("button", { name: /^Branch delta/ }).textContent).toBe("Branch delta (0)");
    expect(page.querySelector("[data-delta-status='empty']")!.textContent).toBe("There are no changes since this branch left main.");
    expect(page.querySelectorAll(".pf-delta__entity")).toHaveLength(0);
  });

  it("says when neither origin/main nor main can be found, naming both [TEST-473]", async () => {
    const repo = await repository("trunk");
    await createCapability({ ...repo.common, name: "Ship", description: "Shipping." });

    const page = openDelta(await repo.project());
    const message = page.querySelector("[data-delta-status='no_base']")!;
    expect(message.textContent).toBe("There is no branch to compare with: neither origin/main nor main was found.");
    expect([...message.querySelectorAll("code")].map((code) => code.textContent)).toEqual(["origin/main", "main"]);
    expect(page.querySelectorAll(".pf-delta__entity")).toHaveLength(0);
  });

  it("names the base branch it used, origin/main before main, and the merge-base commit [TEST-474]", async () => {
    const repo = await repository();
    const mergeBase = repo.git("rev-parse", "HEAD");
    repo.git("checkout", "--quiet", "-b", "feature");
    await createCapability({ ...repo.common, name: "Ship", description: "Shipping." });
    repo.commit("feature");

    const summary = async () => {
      cleanup();
      const page = openDelta(await repo.project());
      const shown = page.querySelector(".pf-delta__summary")!;
      return { text: shown.textContent, commit: shown.querySelector<HTMLElement>(".pf-delta__merge-base")!.title, entities: outline(page) };
    };

    expect(await summary()).toEqual({ text: `Changes since this branch left main at ${mergeBase.slice(0, 7)}, the merge-base.`, commit: mergeBase, entities: ["CAP-002 Added"] });

    // With a remote-tracking main, that is used instead, even when the local main has moved on.
    repo.git("update-ref", "refs/remotes/origin/main", mergeBase);
    repo.git("checkout", "--quiet", "main");
    await createCapability({ ...repo.common, name: "Main only", description: "Only on the local main." });
    repo.commit("local main");
    repo.git("checkout", "--quiet", "feature");
    expect(await summary()).toEqual({ text: `Changes since this branch left origin/main at ${mergeBase.slice(0, 7)}, the merge-base.`, commit: mergeBase, entities: ["CAP-002 Added"] });
  });

  it("counts a branch event as a change even when it was recorded before events main already had [TEST-475]", async () => {
    const repo = await repository();
    repo.git("checkout", "--quiet", "-b", "feature");
    // Recorded after the product was created on main, but before main added CAP-001.
    await createCapability({ ...repo.common, name: "Backdated", description: "Recorded early.", occurredAt: "2026-06-01T09:00:30.000Z" });

    const page = openDelta(await repo.project());
    expect(outline(page)).toEqual(["CAP-002 Added"]);
    expect(page.querySelector('[data-entity-id="CAP-002"] .pf-delta__title')!.textContent).toBe("Backdated");
  });
});

describe("work packages in the branch delta view", () => {
  /**
   * A repository whose main has three criteria, WP-001 with a criteria
   * deliverable holding AC-001 and AC-002 (DEL-001) and two tasks (DEL-002,
   * DEL-003), and WP-002 with one task (DEL-004); checked out on a new branch.
   */
  async function planned() {
    const repo = await repository();
    const { common } = repo;
    await createFeatureWithRequirement({
      ...common, capabilityId: "CAP-001", name: "Plans", description: "Plans.", requirementDescription: "Plans are kept.",
      acceptanceCriterionTexts: ["Given a plan, when it is saved, then it is kept.", "Given a plan, when it is opened, then it is shown.", "Given a plan, when it is shared, then others see it."],
    });
    await createWorkPackage({ ...common, name: "Keep plans", brief: "Keep them.", size: "small" });
    await createDeliverable({ ...common, workPackageId: "WP-001", kind: "criteria", name: "Keeping", description: "Plans are kept." });
    await addDeliverableCriterion({ ...common, deliverableId: "DEL-001", acceptanceCriterionId: "AC-001" });
    await addDeliverableCriterion({ ...common, deliverableId: "DEL-001", acceptanceCriterionId: "AC-002" });
    await createDeliverable({ ...common, workPackageId: "WP-001", kind: "task", name: "Write it up", description: "Docs.", doneWhen: "The docs say so." });
    await createDeliverable({ ...common, workPackageId: "WP-001", kind: "task", name: "Tidy up", description: "Tidy.", doneWhen: "It is tidy." });
    await createWorkPackage({ ...common, name: "Share plans", brief: "Share them." });
    await createDeliverable({ ...common, workPackageId: "WP-002", kind: "task", name: "Try sharing", description: "Try it.", doneWhen: "It was tried." });
    repo.commit("planned");
    repo.git("checkout", "--quiet", "-b", "feature");
    return repo;
  }

  /** The work packages section, indented by depth: each id with its labels, then any details. */
  function workPackageOutline(page: HTMLElement): string[] {
    const section = page.querySelector<HTMLElement>("[aria-label='Work package changes']");
    if (!section) return [];
    return [...section.querySelectorAll<HTMLElement>(".pf-delta__entity")].flatMap((item) => {
      const indent = item.dataset.deliverableId ? "  " : "";
      const labels = [...item.querySelector(":scope > .pf-delta__row .pf-delta__changes")!.children].map((badge) => badge.textContent);
      const details = [...item.querySelectorAll(":scope > .pf-delta__detail")].map((detail) => `${indent}  ${detail.textContent}`);
      return [`${indent}${item.dataset.workPackageId ?? item.dataset.deliverableId}${labels.length > 0 ? ` ${labels.join(", ")}` : ""}`, ...details];
    });
  }

  it("shows a work package the branch added, with its deliverables, each labelled added [TEST-476]", async () => {
    const repo = await planned();
    await createWorkPackage({ ...repo.common, name: "Show plans", brief: "Show them." });
    await createDeliverable({ ...repo.common, workPackageId: "WP-003", kind: "criteria", name: "Showing", description: "Plans are shown." });
    await addDeliverableCriterion({ ...repo.common, deliverableId: "DEL-005", acceptanceCriterionId: "AC-003" });
    await createDeliverable({ ...repo.common, workPackageId: "WP-003", kind: "task", name: "Document showing", description: "Docs.", doneWhen: "Documented." });

    const page = openDelta(await repo.project());
    expect(workPackageOutline(page)).toEqual(["WP-003 Added", "  DEL-005 Added", "  DEL-006 Added"]);
    expect(page.querySelector('[data-work-package-id="WP-003"] .pf-delta__title')!.textContent).toBe("Show plans");
    expect(page.querySelector('[data-deliverable-id="DEL-006"] .pf-badge--deliverable-kind')!.textContent).toBe("Task");


  });

  it("shows a work package whose brief, size and dependencies changed, saying which [TEST-477]", async () => {
    const repo = await planned();
    await changeWorkPackage({ ...repo.common, workPackageId: "WP-001", brief: "Keep them safe.", size: "medium" });
    await addWorkPackageLink("dependency", { ...repo.common, workPackageId: "WP-001", linkedWorkPackageId: "WP-002" });

    const page = openDelta(await repo.project());
    expect(workPackageOutline(page)).toEqual(["WP-001 Changed", "  Changed its brief, size and dependencies."]);
  });

  it("shows a changed deliverable under its work package, naming the criteria added and removed [TEST-478]", async () => {
    const repo = await planned();
    await changeDeliverable({ ...repo.common, deliverableId: "DEL-001", name: "Keeping and sharing" });
    await addDeliverableCriterion({ ...repo.common, deliverableId: "DEL-001", acceptanceCriterionId: "AC-003" });
    await removeDeliverableCriterion({ ...repo.common, deliverableId: "DEL-001", acceptanceCriterionId: "AC-002" });

    const page = openDelta(await repo.project());
    expect(workPackageOutline(page)).toEqual([
      "WP-001",
      "  DEL-001 Changed",
      "    Changed its name.",
      "    Criteria added: AC-003.",
      "    Criteria removed: AC-002.",
    ]);
    expect(page.querySelector('[data-work-package-id="WP-001"]')!.classList.contains("pf-delta__entity--context")).toBe(true);
  });

  it("labels a deliverable given a new status, one moved and one deprecated [TEST-479]", async () => {
    const repo = await planned();
    await setDeliverableStatus({ ...repo.common, deliverableId: "DEL-002", status: "in-progress" });
    await moveDeliverable({ ...repo.common, deliverableId: "DEL-003", workPackageId: "WP-002" });
    await deprecateDeliverable({ ...repo.common, deliverableId: "DEL-004", reason: "Not needed." });

    const page = openDelta(await repo.project());
    expect(page.querySelector('[data-deliverable-id="DEL-002"] .pf-node-status')!.textContent).toBe("TaskIn progress");
    expect(workPackageOutline(page)).toEqual([
      "WP-001",
      "  DEL-002 Status changed",
      "WP-002",
      "  DEL-003 Moved",
      "    Moved here from WP-001.",
      "  DEL-004 Deprecated",
    ]);
  });

  it("labels a work package the branch delivered [TEST-480]", async () => {
    const repo = await planned();
    await setDeliverableStatus({ ...repo.common, deliverableId: "DEL-004", status: "done", commit: null, testEventsDir: repo.testEventsDir });
    await deliverWorkPackage({ ...repo.common, workPackageId: "WP-002", commit: null, testEventsDir: repo.testEventsDir });

    const page = openDelta(await repo.project());
    expect(workPackageOutline(page)).toEqual(["WP-002 Delivered", "  DEL-004 Status changed"]);
    // Delivered once in the tree and once in the details: the label, or the status, but not both.
    const delivered = (scope: Element) => [...scope.querySelectorAll(".pf-badge")].filter((badge) => badge.textContent === "Delivered").length;
    expect(delivered(page.querySelector('nav [data-work-package-id="WP-002"] > .pf-tree__row')!)).toBe(1);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Branch delta" })).getByRole("button", { name: /^WP-002 / }));
    expect(delivered(screen.getByRole("region", { name: "Change details" }).querySelector("article > h2, article > .pf-work-package__status")!.parentElement!)).toBe(1);
    expect(page.querySelector('[data-deliverable-id="DEL-004"] .pf-node-status')!.textContent).toBe("TaskDone");
  });

  it("says the product itself has not changed when only work packages did, and still shows them [TEST-481]", async () => {
    const repo = await planned();
    await deprecateDeliverable({ ...repo.common, deliverableId: "DEL-004", reason: "Not needed." });

    const page = openDelta(await repo.project());
    expect(screen.getByRole("button", { name: /^Branch delta/ }).textContent).toBe("Branch delta (1)");
    expect(page.querySelector("[data-delta-status='product_unchanged']")!.textContent).toBe("The product itself has not changed since this branch left main.");
    expect(page.querySelector("[data-delta-status='empty']")).toBeNull();
    expect(workPackageOutline(page)).toEqual(["WP-002", "  DEL-004 Deprecated"]);
  });

  describe("planning", () => {
    it("shows the unfinished deliverable and work package a changed criterion is planned in [TEST-496]", async () => {
      const repo = await planned();
      await changeAcceptanceCriterion({ ...repo.common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-002", text: "Given a saved plan, when it is opened, then it is shown." });
      const page = openDelta(await repo.project());
      expect(page.querySelector('nav [data-entity-id="AC-002"] [data-unplanned]')).toBeNull();

      fireEvent.click(within(screen.getByRole("navigation", { name: "Branch delta" })).getByRole("button", { name: /^AC-002 / }));
      const details = screen.getByRole("region", { name: "Change details" });
      expect(details.querySelector('[data-planned-in="DEL-001"]')!.textContent).toBe("Planned in DEL-001 Keeping, of WP-001 Keep plans.");
    });

    it("marks a changed criterion in no unfinished deliverable as not planned, and counts them [TEST-497]", async () => {
      const repo = await planned();
      await changeAcceptanceCriterion({ ...repo.common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-002", text: "Given a saved plan, when it is opened, then it is shown." });
      await changeAcceptanceCriterion({ ...repo.common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-003", text: "Given a plan, when it is shared, then everyone invited sees it." });
      const page = openDelta(await repo.project());
      expect(page.querySelector("[data-unplanned='1']")!.textContent).toBe("1 of 2 changed acceptance criteria are not planned in any unfinished deliverable, nor delivered as they are now.");
      expect(page.querySelector('nav [data-entity-id="AC-003"] [data-unplanned]')!.textContent).toBe("Not planned");

      fireEvent.click(within(screen.getByRole("navigation", { name: "Branch delta" })).getByRole("button", { name: /^AC-003 / }));
      const details = screen.getByRole("region", { name: "Change details" });
      expect(details.querySelector('[data-planned-in=""]')!.textContent).toBe("Not planned in any unfinished deliverable, nor delivered as it is now.");
    });
  });
  describe("delivered criteria", () => {
    /** Writes a finished local Linux run in which each test listed passed. */
    async function passed(testEventsDir: string, runId: string, testIds: string[]): Promise<void> {
      let sequence = 0;
      const line = (body: Record<string, unknown>) =>
        JSON.stringify({ schema_version: 1, run_id: runId, sequence: ++sequence, occurred_at: new Date(Date.now() - 600_000 + sequence * 1000).toISOString(), ...body });
      const lines = [line({ type: "run_started", commit: null, branch: "feature", dirty: false, source: "local", platform: { os: "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } })];
      for (const testId of testIds) {
        lines.push(line({ type: "test_started", test_id: testId }), line({ type: "test_finished", test_id: testId, status: "passed", duration_ms: 5 }));
      }
      lines.push(line({ type: "run_finished" }));
      await mkdir(testEventsDir, { recursive: true });
      await writeFile(path.join(testEventsDir, `${runId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
    }

    it("shows a criterion delivered as it is now as delivered, not as unplanned, unlike one changed since [TEST-498]", async () => {
      const repo = await planned();
      const { common, testEventsDir } = repo;
      const onLinux = { ...common, testEventsDir, platform: "linux", commit: null };
      await createRequirementWithCriteria({ ...common, featureId: "FEAT-001", description: "Plans can be archived.", acceptanceCriterionTexts: ["Given a plan, when it is archived, then it is hidden.", "Given an archived plan, when it is restored, then it is shown."] });
      await createTest({ ...common, acceptanceCriterionId: "AC-004", description: "Archive a plan." });
      await createTest({ ...common, acceptanceCriterionId: "AC-005", description: "Restore a plan." });
      await createWorkPackage({ ...common, name: "Archive plans", brief: "Archive them." });
      await createDeliverable({ ...common, workPackageId: "WP-003", kind: "criteria", name: "Archiving", description: "Plans are archived." });
      await addDeliverableCriterion({ ...common, deliverableId: "DEL-005", acceptanceCriterionId: "AC-004" });
      await addDeliverableCriterion({ ...common, deliverableId: "DEL-005", acceptanceCriterionId: "AC-005" });
      await passed(testEventsDir, "run-1", ["TEST-001", "TEST-002"]);
      await setDeliverableStatus({ ...onLinux, deliverableId: "DEL-005", status: "done" });
      await deliverWorkPackage({ ...onLinux, workPackageId: "WP-003" });
      await changeAcceptanceCriterion({ ...common, testEventsDir, acceptanceCriterionId: "AC-005", text: "Given an archived plan, when it is restored, then it is shown again." });

      const page = openDelta(await repo.project());
      expect(page.querySelector("[data-unplanned='1']")!.textContent).toBe("1 of 2 changed acceptance criteria are not planned in any unfinished deliverable, nor delivered as they are now.");
      expect(page.querySelector('nav [data-entity-id="AC-004"] [data-unplanned]')).toBeNull();
      expect(page.querySelector('nav [data-entity-id="AC-005"] [data-unplanned]')!.textContent).toBe("Not planned");

      fireEvent.click(within(screen.getByRole("navigation", { name: "Branch delta" })).getByRole("button", { name: /^AC-004 / }));
      const details = screen.getByRole("region", { name: "Change details" });
      expect(details.querySelector('[data-planning="delivered"]')!.textContent).toBe("Delivered in DEL-005 Archiving, of WP-003 Archive plans.");
    });
  });
  describe("laid out like the product model view", () => {
    /** On the planned repository's branch: AC-002 reworded, WP-001's brief changed and DEL-001 renamed. */
    async function changed() {
      const repo = await planned();
      await changeAcceptanceCriterion({ ...repo.common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-002", text: "Given a saved plan, when it is opened, then it is shown." });
      await changeWorkPackage({ ...repo.common, workPackageId: "WP-001", brief: "Keep them safe." });
      await changeDeliverable({ ...repo.common, deliverableId: "DEL-001", name: "Keeping safely" });
      return repo;
    }
    const details = () => screen.getByRole("region", { name: "Change details" });
    const tree = () => screen.getByRole("navigation", { name: "Branch delta" });
    const choose = (id: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Branch delta" })).getByRole("button", { name: new RegExp(`^${id} `) }));

    it("shows the selected entity, work package or deliverable beside the tree, as the other views do [TEST-482]", async () => {
      const repo = await changed();
      const page = openDelta(await repo.project());
      expect(details().textContent).toBe("Choose a change to see its details.");

      choose("AC-002");
      expect(page.querySelector('[data-entity-id="AC-002"] .pf-tree__label')!.getAttribute("aria-current")).toBe("true");
      expect(details().querySelector(".pf-details__id")!.textContent).toBe("AC-002");
      expect(details().textContent).toContain("Given a saved plan, when it is opened, then it is shown.");

      choose("WP-001");
      expect(details().querySelector(".pf-details__id")!.textContent).toBe("WP-001");
      expect(details().textContent).toContain("Keep them safe.");
      expect(details().querySelector("[data-delta-selected]")).toBeNull();

      choose("DEL-001");
      expect(details().querySelector(".pf-details__id")!.textContent).toBe("WP-001");
      expect(details().querySelector("[data-delta-selected]")!.getAttribute("data-deliverable-id")).toBe("DEL-001");

      // A link still opens it in its own view.
      fireEvent.click(within(details()).getByRole("button", { name: "Open WP-001 in the work packages view" }));
      expect(screen.getByRole("region", { name: "Work package details" }).querySelector(".pf-details__id")!.textContent).toBe("WP-001");
    });

    it("collapses and expands entities and work packages that have children [TEST-483]", async () => {
      const repo = await changed();
      const page = openDelta(await repo.project());
      const shown = (id: string) => page.querySelector(`[data-entity-id="${id}"], [data-deliverable-id="${id}"]`) !== null;
      expect([shown("REQ-001"), shown("AC-002"), shown("DEL-001")]).toEqual([true, true, true]);

      fireEvent.click(screen.getByRole("button", { name: "Collapse FEAT-001" }));
      fireEvent.click(screen.getByRole("button", { name: "Collapse WP-001" }));
      expect([shown("REQ-001"), shown("AC-002"), shown("DEL-001")]).toEqual([false, false, false]);

      fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
      fireEvent.click(screen.getByRole("button", { name: "Expand WP-001" }));
      expect([shown("REQ-001"), shown("AC-002"), shown("DEL-001")]).toEqual([true, true, true]);
    });

    it("starts with capabilities expanded and features collapsed, as the product model tree does [TEST-484]", async () => {
      const repo = await changed();
      openDelta(await repo.project(), { expand: false });
      const shown = (id: string) => tree().querySelector(`[data-entity-id="${id}"]`) !== null;
      expect(screen.getByRole("button", { name: "Collapse CAP-001" }).getAttribute("aria-expanded")).toBe("true");
      expect([shown("FEAT-001"), shown("REQ-001"), shown("AC-002")]).toEqual([true, false, false]);

      fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
      expect([shown("REQ-001"), shown("AC-002")]).toEqual([true, true]);
    });

    it("expands the ancestors of an entity selected from the details, so it shows in the tree [TEST-485]", async () => {
      const repo = await changed();
      openDelta(await repo.project(), { expand: false });
      choose("FEAT-001");
      expect(tree().querySelector('[data-entity-id="AC-002"]')).toBeNull();

      fireEvent.click(within(details()).getAllByRole("button", { name: /AC-002/ })[0]);
      expect(details().querySelector(".pf-details__id")!.textContent).toBe("AC-002");
      expect(tree().querySelector('[data-entity-id="AC-002"] .pf-tree__label')!.getAttribute("aria-current")).toBe("true");
    });

    it("starts with work packages collapsed, and expands one when a deliverable in it is selected from the details [TEST-503]", async () => {
      const repo = await changed();
      openDelta(await repo.project(), { expand: false });
      const deliverableShown = () => tree().querySelector('[data-deliverable-id="DEL-001"]') !== null;
      expect(screen.getByRole("button", { name: "Expand WP-001" }).getAttribute("aria-expanded")).toBe("false");
      expect(deliverableShown()).toBe(false);

      fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
      choose("AC-002");
      // The note naming the deliverable the changed criterion is planned in.
      fireEvent.click(within(details().querySelector<HTMLElement>('[data-planned-in="DEL-001"]')!).getByRole("button", { name: "DEL-001" }));
      expect(screen.getByRole("button", { name: "Collapse WP-001" }).getAttribute("aria-expanded")).toBe("true");
      expect(deliverableShown()).toBe(true);
    });

    it("scrolls the details back to the top for an entity or work package, and to the start of a deliverable [TEST-487]", async () => {
      const repo = await changed();
      openDelta(await repo.project());
      const panel = details();
      // jsdom does no layout, so the deliverable is put 300 pixels below the top of the panel.
      const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        const top = this.dataset.deliverableId === "DEL-001" && this.closest(".pf-review__details") ? 400 : this.classList.contains("pf-review__details") ? 100 : 0;
        return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
      });
      try {
        panel.scrollTop = 500;
        choose("AC-002");
        expect(panel.scrollTop).toBe(0);

        panel.scrollTop = 500;
        choose("WP-001");
        expect(panel.scrollTop).toBe(0);

        panel.scrollTop = 500;
        choose("DEL-001");
        // Its start, less a little room for its outline.
        expect(panel.scrollTop).toBe(292);
      } finally {
        box.mockRestore();
      }
    });

    it("shows beneath the selected item only what the branch added or modified, and the parents on the way to it [TEST-489]", async () => {
      const repo = await planned();
      // An unchanged requirement beside the changed one, on main before the branch's changes.
      repo.git("checkout", "--quiet", "main");
      await createRequirementWithCriteria({ ...repo.common, featureId: "FEAT-001", description: "Plans can be printed.", acceptanceCriterionTexts: ["Given a plan, when it is printed, then it is on paper."] });
      repo.commit("another requirement");
      repo.git("checkout", "--quiet", "feature");
      repo.git("merge", "--quiet", "--ff-only", "main");
      await changeAcceptanceCriterion({ ...repo.common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-002", text: "Given a saved plan, when it is opened, then it is shown." });
      await changeDeliverable({ ...repo.common, deliverableId: "DEL-001", name: "Keeping safely" });
      openDelta(await repo.project());

      choose("FEAT-001");
      const contents = details().querySelector("[aria-label='Contents of FEAT-001']")!;
      expect([...contents.querySelectorAll<HTMLElement>("[data-entity-id]")].map((item) => item.dataset.entityId)).toEqual(["REQ-001", "AC-002"]);
      expect(contents.querySelector('[data-entity-id="AC-002"] .pf-badge--delta')!.textContent).toBe("Changed");
      expect(contents.querySelector('[data-entity-id="REQ-001"] > .pf-doc__heading .pf-badge--delta')).toBeNull();
      expect(details().querySelector(".pf-details__title .pf-badge--delta")).toBeNull();

      choose("WP-001");
      expect([...details().querySelectorAll<HTMLElement>("[data-deliverable-id]")].map((item) => item.dataset.deliverableId)).toEqual(["DEL-001"]);
      expect(details().querySelector('[data-deliverable-id="DEL-001"] .pf-badge--delta')!.textContent).toBe("Changed");

      choose("AC-002");
      expect(details().querySelector(".pf-details__title .pf-badge--delta")!.textContent).toBe("Changed");
    });
  });
});

describe("before and after in the branch delta view", () => {
  /**
   * On main: FEAT-001 "Plans" with REQ-001, holding AC-001 (tested by TEST-001)
   * and AC-002. On the branch: AC-002 reworded, FEAT-001 renamed, REQ-002
   * added, TEST-001 moved to AC-002, and AC-001 deprecated.
   */
  async function changedOnBranch() {
    const repo = await repository();
    const { common } = repo;
    await createFeatureWithRequirement({
      ...common, capabilityId: "CAP-001", name: "Plans", description: "Plans.", requirementDescription: "Plans are kept.",
      acceptanceCriterionTexts: ["Given a plan, when it is saved, then it is kept.", "Given a plan, when it is opened, then it is shown."],
    });
    await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "Save a plan." });
    repo.commit("main");
    repo.git("checkout", "--quiet", "-b", "feature");
    await changeAcceptanceCriterion({ ...common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-002", text: "Given a saved plan, when it is opened, then it is shown." });
    await changeFeature({ ...common, featureId: "FEAT-001", name: "Plans and sharing" });
    await createRequirementWithCriteria({ ...common, featureId: "FEAT-001", description: "Plans can be shared.", acceptanceCriterionTexts: [] });
    await moveTest({ ...common, testId: "TEST-001", acceptanceCriterionId: "AC-002" });
    await deprecateAcceptanceCriterion({ ...common, acceptanceCriterionId: "AC-001", reason: "Covered by AC-002." });
    openDelta(await repo.project());
    return repo;
  }
  const details = () => screen.getByRole("region", { name: "Change details" });
  const choose = (id: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Branch delta" })).getByRole("button", { name: new RegExp(`^${id} `) }));
  /** The before and after shown for an entity in the details: each line's text, with removed words in [-...-] and added ones in {+...+}. */
  const beforeAndAfter = (id: string): string[] => {
    const shown = details().querySelector(`[data-before-after="${id}"]`);
    if (!shown) return [];
    return [...shown.querySelectorAll("p")].map((line) => {
      const copy = line.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("del").forEach((removed) => removed.replaceWith(`[-${removed.textContent}-]`));
      copy.querySelectorAll("ins").forEach((added) => added.replaceWith(`{+${added.textContent}+}`));
      return copy.textContent!.replace(/\s+/g, " ").trim();
    });
  };

  it("shows a reworded text and a renamed name at the merge-base and on the branch, with the differences marked [TEST-490]", async () => {
    await changedOnBranch();
    choose("AC-002");
    const lines = beforeAndAfter("AC-002");
    expect(lines[0]).toBe("Text at the merge-base: Given a plan, when it is opened, then it is shown.");
    expect(lines[1]).toMatch(/^Text on this branch: Given a \{\+saved ?\+\} ?plan, when it is opened, then it is shown\.$/);

    choose("FEAT-001");
    expect(beforeAndAfter("FEAT-001")).toEqual(["Name at the merge-base: Plans", expect.stringMatching(/^Name on this branch: Plans ?\{\+ ?and sharing\+\}$/)]);
    // In the feature's contents, the reworded criterion beneath it shows its before and after too.
    expect(beforeAndAfter("AC-002")[0]).toBe("Text at the merge-base: Given a plan, when it is opened, then it is shown.");
  });

  it("shows only the branch version of an entity the branch added [TEST-491]", async () => {
    await changedOnBranch();
    choose("REQ-002");
    expect(beforeAndAfter("REQ-002")).toEqual([]);
    expect(details().textContent).toContain("Plans can be shared.");
    expect(details().textContent).not.toContain("at the merge-base");
  });

  it("shows why an entity was deprecated [TEST-492]", async () => {
    await changedOnBranch();
    choose("AC-001");
    expect(beforeAndAfter("AC-001")).toEqual(["Deprecated on this branch: Covered by AC-002."]);
  });

  it("shows the parent a moved entity was under at the merge-base and is under on the branch [TEST-493]", async () => {
    await changedOnBranch();
    choose("TEST-001");
    expect(beforeAndAfter("TEST-001")).toEqual([
      "At the merge-base, under AC-001 Given a plan, when it is saved, then it is kept.",
      "On this branch, under AC-002 Given a saved plan, when it is opened, then it is shown.",
    ]);
  });
});

describe("reconciliation in the branch delta view", () => {
  it("says the branch reconciles cleanly with main, naming main's commit [TEST-494]", async () => {
    const repo = await repository();
    const main = repo.git("rev-parse", "main");
    repo.git("checkout", "--quiet", "-b", "feature");
    await createCapability({ ...repo.common, name: "Ship", description: "Shipping." });

    const page = openDelta(await repo.project());
    expect(page.querySelector("[data-reconciliation]")!.textContent).toBe(`Reconciles cleanly with main at ${main.slice(0, 7)}.`);
    expect(page.querySelector("[data-conflict]")).toBeNull();
  });

  it("shows a conflict on the entity main changed since the branch left it, with main's event [TEST-495]", async () => {
    const repo = await repository();
    const { common } = repo;
    await createFeatureWithRequirement({
      ...common, capabilityId: "CAP-001", name: "Plans", description: "Plans.", requirementDescription: "Plans are kept.",
      acceptanceCriterionTexts: ["Given a plan, when it is saved, then it is kept."],
      occurredAt: "2026-06-01T09:10:00.000Z",
    });
    repo.commit("feature");
    repo.git("checkout", "--quiet", "-b", "feature");
    // main rewords the criterion after the branch left it; on another day, so the two events' ids differ.
    repo.git("checkout", "--quiet", "main");
    await changeAcceptanceCriterion({ ...common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-001", text: "Given a plan, when it is saved, then it is kept safe.", occurredAt: "2026-06-02T09:00:00.000Z" });
    repo.commit("main rewords AC-001");
    repo.git("checkout", "--quiet", "feature");
    await changeAcceptanceCriterion({ ...common, testEventsDir: repo.testEventsDir, acceptanceCriterionId: "AC-001", text: "Given a plan, when it is saved, then it is kept for a year.", occurredAt: "2026-06-03T09:00:00.000Z" });

    const page = openDelta(await repo.project());
    const summary = page.querySelector("[data-reconciliation='conflicts']")!;
    expect(summary.querySelector("p")!.textContent).toBe(`Does not reconcile with main at ${repo.git("rev-parse", "main").slice(0, 7)}: 1 conflict.`);
    expect(page.querySelector('nav [data-entity-id="AC-001"] [data-conflict]')!.textContent).toBe("Conflict");

    fireEvent.click(within(screen.getByRole("navigation", { name: "Branch delta" })).getByRole("button", { name: /^AC-001 / }));
    const details = screen.getByRole("region", { name: "Change details" });
    expect(details.querySelector('[data-conflict-on="AC-001"]')!.textContent).toBe(
      "Conflict with main: EVT-20260603-0001 (AcceptanceCriterionChanged) expected revision 1, but main has revision 2, changed by EVT-20260602-0001 (AcceptanceCriterionChanged).",
    );
  });
});