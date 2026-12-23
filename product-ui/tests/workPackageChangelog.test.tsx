// @vitest-environment jsdom
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { addDeliverableCriterion, createDeliverable, moveDeliverable } from "../../product-tools/src/commands/deliverables.js";
import { createWorkPackage } from "../../product-tools/src/commands/workPackages.js";
import { replayEvents } from "../../product-tools/src/projection/replay.js";
import { validateEvents } from "../../product-tools/src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "../../product-tools/tests/helpers/specify.js";
import { ProductModelView } from "../src/renderer/index.js";
import { buildProjectionViewModel } from "../src/server/buildProjectionViewModel.js";

const roots: string[] = [];
afterEach(async () => {
  cleanup();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** The summaries in the changelog of the selected work package, newest first. */
function workPackageChangelog(): string[] {
  const details = screen.getByRole("region", { name: "Work package details" });
  const changelog = [...details.querySelectorAll<HTMLElement>("section[aria-label='Changelog']")].at(-1)!;
  return [...changelog.querySelectorAll(".pf-changelog__summary")].map((summary) => summary.textContent ?? "");
}

function select(id: string): void {
  fireEvent.click(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: new RegExp(`^${id}`) }));
}

describe("work package changelogs", () => {
  it("show deliverables added, moved in and moved out, and each deliverable's own changes [TEST-429]", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "work-package-changelog-"));
    roots.push(root);
    const store = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
    let minute = 0;
    const at = () => `2026-06-01T10:${String(minute++).padStart(2, "0")}:00.000Z`;
    await createProduct({ name: "Sample", description: "A product used as test data.", occurredAt: at(), ...store });
    await createCapability({ name: "Plan", description: "Planning.", occurredAt: at(), ...store });
    await createFeatureWithRequirement({
      capabilityId: "CAP-001",
      name: "Plans",
      description: "Keeps plans.",
      requirementDescription: "The system shall keep plans.",
      acceptanceCriterionTexts: ["Given a plan, when saved, then it is kept."],
      occurredAt: at(),
      ...store,
    });
    await createWorkPackage({ name: "First", brief: "Build the first part.", occurredAt: at(), ...store });
    await createWorkPackage({ name: "Second", brief: "Build the second part.", occurredAt: at(), ...store });
    await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "Behaviour", description: "What it does.", occurredAt: at(), ...store });
    await createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Describe it.", doneWhen: "Described.", occurredAt: at(), ...store });
    await moveDeliverable({ deliverableId: "DEL-002", workPackageId: "WP-002", occurredAt: at(), ...store });
    await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", occurredAt: at(), ...store });

    const validation = await validateEvents(store.eventsRoot);
    expect(validation.errors).toEqual([]);
    render(<ProductModelView projection={buildProjectionViewModel(replayEvents(validation.events), validation.events)} />);
    fireEvent.click(screen.getByRole("button", { name: /^Work packages/ }));

    select("WP-001");
    expect(workPackageChangelog()).toEqual(["Deliverable DEL-002 moved to WP-002", "Deliverable DEL-002 added", "Deliverable DEL-001 added", "Work package added"]);
    const deliverable = document.querySelector<HTMLElement>("[data-deliverable-id='DEL-001']")!;
    const changes = deliverable.querySelector<HTMLDetailsElement>(".pf-deliverable__changes")!;
    expect(changes.querySelector("summary")!.textContent).toBe("Changes to DEL-001 (2)");
    fireEvent.click(changes.querySelector("summary")!);
    expect([...changes.querySelectorAll(".pf-changelog__summary")].map((summary) => summary.textContent)).toEqual(["Acceptance criterion AC-001 added", "Deliverable added"]);

    select("WP-002");
    expect(workPackageChangelog()).toEqual(["Deliverable DEL-002 moved here from WP-001", "Work package added"]);
  });
});
