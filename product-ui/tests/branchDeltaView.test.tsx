// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../../product-tools/src/commands/changeAcceptanceCriterion.js";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { createTest } from "../../product-tools/src/commands/createTest.js";
import { deprecateFeature } from "../../product-tools/src/commands/deprecateFeature.js";
import { moveTest } from "../../product-tools/src/commands/moveTest.js";
import { setCapabilityStatus } from "../../product-tools/src/commands/setCapabilityStatus.js";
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

/** Opens the branch delta view of a rendered projection. */
function openDelta(projection: ProjectionViewModel): HTMLElement {
  render(<ProductModelView projection={projection} />);
  fireEvent.click(screen.getByRole("button", { name: /^Branch delta/ }));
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
      "CAP-002 Status changed, Scoped",
      "  FEAT-002 Deprecated",
    ]);
    const entity = (id: string) => page.querySelector<HTMLElement>(`[data-entity-id="${id}"]`)!;
    expect(entity("AC-001").classList.contains("pf-delta__entity--context")).toBe(true);
    expect(entity("AC-002").classList.contains("pf-delta__entity--context")).toBe(false);
    expect(entity("AC-003").querySelector(".pf-delta__title")!.textContent).toBe("Given a plan, when it is shared, then others see it.");
    expect(entity("TEST-001").querySelector(".pf-delta__title")!.textContent).toBe("Save a plan.");

    // An entity opens in the product model view.
    fireEvent.click(screen.getByRole("button", { name: "AC-003" }));
    expect(screen.getByRole("region", { name: "Entity details" }).textContent).toContain("Given a plan, when it is shared, then others see it.");
  });

  it("says there are no changes when the branch has no product events since the merge-base [TEST-472]", async () => {
    const repo = await repository();
    repo.git("checkout", "--quiet", "-b", "feature");

    const page = openDelta(await repo.project());
    expect(screen.getByRole("button", { name: /^Branch delta/ }).textContent).toBe("Branch delta (0)");
    expect(page.querySelector("[data-delta-status='empty']")!.textContent).toBe("There are no changes to the product since this branch left main.");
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
