import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { replayEvents } from "../src/projection/replay.js";
import { projectTestResults } from "../src/testResults/projectResults.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { validateEvents } from "../src/validation/validateEvents.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function storeWithCapability(): Promise<{ tempRoot: string; eventsRoot: string; modelRoot: string }> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "create-feature-"));
  const eventsRoot = path.join(tempRoot, "product-events");
  const modelRoot = path.join(tempRoot, "product-model");
  tempDirs.push(tempRoot);
  await createProduct({ name: "Product Factory", description: "Event-sourced product knowledge.", occurredAt: "2026-05-31T09:00:00.000Z", eventsRoot, modelRoot });
  await createCapability({ name: "Manage product model structure", description: "Defines the product model's structure.", occurredAt: "2026-05-31T09:05:00.000Z", eventsRoot, modelRoot });
  return { tempRoot, eventsRoot, modelRoot };
}

describe("createFeature", () => {
  it("writes one FeatureAdded event, and the feature has no requirements and no tests [TEST-350]", async () => {
    const { tempRoot, eventsRoot, modelRoot } = await storeWithCapability();

    const result = await createFeature({
      capabilityId: "CAP-001",
      name: "Export requirements to Markdown",
      description: "Exports structured requirements as Markdown.",
      changeProposalId: "CHG-002",
      occurredAt: "2026-06-01T10:00:00.000Z",
      eventsRoot,
      modelRoot,
    });

    expect(result).toEqual({
      featureId: "FEAT-001",
      eventId: "EVT-20260601-0001",
      file: path.join(eventsRoot, "2026", "06", "01", "EVT-20260601-0001-feature-added.yaml"),
    });
    expect(await readdir(path.join(eventsRoot, "2026", "06", "01"))).toEqual(["EVT-20260601-0001-feature-added.yaml"]);

    const validation = await validateEvents(eventsRoot);
    expect(validation.errors).toEqual([]);
    expect(validation.events.map(({ event }) => event.type)).toEqual(["ProductCreated", "CapabilityAdded", "FeatureAdded"]);

    const featureYaml = await readFile(path.join(modelRoot, "features", "FEAT-001-export-requirements-to-markdown.yaml"), "utf8");
    expect(featureYaml).toContain("capability_id: CAP-001");
    expect(featureYaml).toContain("requirement_ids: []");
    const capabilityYaml = (await readdir(path.join(modelRoot, "capabilities"))).find((file) => file.startsWith("CAP-001"))!;
    expect(await readFile(path.join(modelRoot, "capabilities", capabilityYaml), "utf8")).toContain("- FEAT-001");

    const state = replayEvents(validation.events);
    expect(state.requirements.size).toBe(0);
    const results = projectTestResults({ read: await readTestEvents(path.join(tempRoot, "test-events")), state, productEvents: validation.events, repoRoot: tempRoot });
    expect(results.testStatuses.get("FEAT-001")).toMatchObject({ coverage: "no_tests", platforms: [] });
  });
});
