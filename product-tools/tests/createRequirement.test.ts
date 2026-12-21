import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createRequirement } from "../src/commands/createRequirement.js";
import { validateEvents } from "../src/validation/validateEvents.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function storeWithCapability(): Promise<{ tempRoot: string; eventsRoot: string; modelRoot: string }> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "create-requirement-"));
  const eventsRoot = path.join(tempRoot, "product-events");
  const modelRoot = path.join(tempRoot, "product-model");
  tempDirs.push(tempRoot);
  await createProduct({ name: "Product Factory", description: "Event-sourced product knowledge.", occurredAt: "2026-05-31T09:00:00.000Z", eventsRoot, modelRoot });
  await createCapability({ name: "Manage product model structure", description: "Defines the product model's structure.", occurredAt: "2026-05-31T09:05:00.000Z", eventsRoot, modelRoot });
  return { tempRoot, eventsRoot, modelRoot };
}

describe("createRequirement", () => {
  it("writes one RequirementAdded event, and the requirement has no acceptance criteria [TEST-351]", async () => {
    const { eventsRoot, modelRoot } = await storeWithCapability();
    await createFeature({ capabilityId: "CAP-001", name: "Export requirements to Markdown", description: "Exports structured requirements as Markdown.", occurredAt: "2026-05-31T09:10:00.000Z", eventsRoot, modelRoot });

    const result = await createRequirement({
      featureId: "FEAT-001",
      description: "The system shall preserve heading structure when exporting requirements as Markdown.",
      changeProposalId: "CHG-003",
      occurredAt: "2026-06-01T10:00:00.000Z",
      eventsRoot,
      modelRoot,
    });

    expect(result).toEqual({
      requirementId: "REQ-001",
      eventId: "EVT-20260601-0001",
      file: path.join(eventsRoot, "2026", "06", "01", "EVT-20260601-0001-requirement-added.yaml"),
    });
    expect(await readdir(path.join(eventsRoot, "2026", "06", "01"))).toEqual(["EVT-20260601-0001-requirement-added.yaml"]);

    const validation = await validateEvents(eventsRoot);
    expect(validation.errors).toEqual([]);
    expect(validation.events.map(({ event }) => event.type)).toEqual(["ProductCreated", "CapabilityAdded", "FeatureAdded", "RequirementAdded"]);

    const requirementEventYaml = await readFile(result.file, "utf8");
    expect(requirementEventYaml).toContain("entity_type: feature");
    expect(requirementEventYaml).toContain("entity_id: FEAT-001");
    expect(requirementEventYaml).toContain("expected_revision: 1");

    const featureYaml = await readFile(path.join(modelRoot, "features", "FEAT-001-export-requirements-to-markdown.yaml"), "utf8");
    expect(featureYaml).toContain("- REQ-001");
    const requirementYaml = await readFile(path.join(modelRoot, "requirements", "REQ-001.yaml"), "utf8");
    expect(requirementYaml).toContain("feature_id: FEAT-001");
    expect(requirementYaml).toContain("acceptance_criterion_ids: []");
    expect(requirementYaml).toContain("revision: 1");
  });
});
