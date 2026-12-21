// @vitest-environment jsdom
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { createTest } from "../../product-tools/src/commands/createTest.js";
import { deprecateAcceptanceCriterion, deprecateRequirement, deprecateTest } from "../../product-tools/src/commands/deprecateEntity.js";
import { createRequirement } from "../../product-tools/src/commands/createRequirement.js";
import { replayEvents } from "../../product-tools/src/projection/replay.js";
import { validateEvents } from "../../product-tools/src/validation/validateEvents.js";
import { ProductModelView } from "../src/renderer/index.js";
import { buildProjectionViewModel } from "../src/server/buildProjectionViewModel.js";
import { createFeatureWithRequirement, createRequirementWithCriteria } from "../../product-tools/tests/helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

it("still shows a deprecated requirement, acceptance criterion and test scenario, marked Deprecated with the reason [TEST-332]", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "deprecations-view-"));
  tempDirs.push(root);
  const common = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  await createProduct({ name: "P", description: "Product.", ...common });
  await createCapability({ name: "C", description: "Capability.", ...common });
  await createFeatureWithRequirement({ capabilityId: "CAP-001", name: "F", description: "Feature.", requirementDescription: "R1.", acceptanceCriterionTexts: ["A1", "A2"], ...common });
  await createRequirementWithCriteria({ featureId: "FEAT-001", description: "R2.", acceptanceCriterionTexts: ["A3"], ...common });
  await createTest({ acceptanceCriterionId: "AC-001", description: "S1", ...common });
  await deprecateRequirement({ requirementId: "REQ-002", reason: "Requirement reason.", ...common });
  await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "Criterion reason.", ...common });
  await deprecateTest({ testId: "TEST-001", reason: "Test reason.", ...common });
  const validation = await validateEvents(common.eventsRoot);
  const projection = buildProjectionViewModel(replayEvents(validation.events), validation.events);

  for (const [id, reason] of [["REQ-002", "Requirement reason."], ["AC-002", "Criterion reason."], ["TEST-001", "Test reason."]]) {
    cleanup();
    render(<ProductModelView projection={projection} defaultSelectedId={id} />);
    const tree = document.querySelector<HTMLElement>(`.pf-review__tree [data-entity-id="${id}"]`);
    expect(tree, id).toBeTruthy();
    expect(within(tree!.querySelector<HTMLElement>(":scope > .pf-tree__row")!).getByText("Deprecated"), id).toBeTruthy();
    const details = screen.getByRole("region", { name: "Entity details" });
    const entity = details.querySelector<HTMLElement>(`[data-entity-id="${id}"]`)!;
    expect(within(entity).getAllByText("Deprecated").length, id).toBeGreaterThan(0);
    expect(within(entity).getAllByText(reason).length, id).toBeGreaterThan(0);
  }
});
