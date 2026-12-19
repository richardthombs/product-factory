import path from "node:path";
import { describe, expect, it } from "vitest";
import { CAPABILITY_STATUSES, FEATURE_STATUSES } from "../../product-tools/src/domain/status.js";
import { replayEvents } from "../../product-tools/src/projection/replay.js";
import type { ProductEvent } from "../../product-tools/src/schemas/events.js";
import type { LoadedEvent } from "../../product-tools/src/validation/types.js";
import { validateEvents } from "../../product-tools/src/validation/validateEvents.js";
import type { EntityView, ProjectionViewModel } from "../src/contract/projectionViewModel.js";
import { childrenOf } from "../src/renderer/projectionIndex.js";
import { buildProjectionViewModel } from "../src/server/buildProjectionViewModel.js";

const actor = { type: "agent", id: "test" } as const;

function loaded(id: string, minute: number, type: ProductEvent["type"], payload: Record<string, unknown>): LoadedEvent {
  return {
    path: `${id}.yaml`,
    event: {
      id,
      type,
      occurred_at: `2026-06-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
      actor,
      payload,
    } as ProductEvent,
  };
}

function sampleEvents(): LoadedEvent[] {
  return [
    loaded("EVT-20260601-0001", 0, "ProductCreated", { product_id: "PROD-001", name: "Example", description: "Example product." }),
    loaded("EVT-20260601-0002", 1, "CapabilityAdded", { capability_id: "CAP-002", name: "Second", description: "Second capability." }),
    loaded("EVT-20260601-0003", 2, "CapabilityAdded", { capability_id: "CAP-001", name: "First", description: "First capability." }),
    loaded("EVT-20260601-0004", 3, "FeatureAdded", { feature_id: "FEAT-001", capability_id: "CAP-001", name: "Feature", description: "A feature." }),
    loaded("EVT-20260601-0005", 4, "RequirementAdded", { requirement_id: "REQ-001", feature_id: "FEAT-001", description: "Original." }),
    loaded("EVT-20260601-0006", 5, "AcceptanceCriterionAdded", { acceptance_criterion_id: "AC-002", requirement_id: "REQ-001", text: "Second criterion." }),
    loaded("EVT-20260601-0007", 6, "AcceptanceCriterionAdded", { acceptance_criterion_id: "AC-001", requirement_id: "REQ-001", text: "First criterion." }),
    loaded("EVT-20260601-0008", 7, "TestCreated", { test_id: "TEST-001", acceptance_criterion_id: "AC-001", file_path: "tests/a.test.ts", test_name: "covers the first criterion" }),
    loaded("EVT-20260601-0009", 8, "RequirementChanged", { requirement_id: "REQ-001", description: "Refined." }),
    loaded("EVT-20260601-0010", 9, "FeatureStatusChanged", { feature_id: "FEAT-001", status: "in_delivery", reason: "Started." }),
  ];
}

describe("buildProjectionViewModel", () => {
// AC: AC-035, AC-036
  it("builds a nested projection view model with derived revisions and linked tests", () => {
    const events = sampleEvents();
    const model = buildProjectionViewModel(replayEvents(events), events, {
      branch: "main",
      generatedAt: "2026-06-01T11:00:00.000Z",
    });

    expect(model.schemaVersion).toBe(1);
    expect(model.source).toEqual({
      branch: "main",
      eventCount: 10,
      lastEventId: "EVT-20260601-0010",
      lastOccurredAt: "2026-06-01T10:09:00.000Z",
    });

    // Ordered by id, like product-model/project.md.
    expect(model.capabilities.map((capability) => capability.id)).toEqual(["CAP-001", "CAP-002"]);

    // Adding a child also counts as a revision of its immediate parent.
    const feature = model.capabilities[0].features[0];
    expect(feature).toMatchObject({ id: "FEAT-001", status: "in_delivery", statusReason: "Started." });
    expect(feature.revision).toEqual({ revision: 3, lastEventId: "EVT-20260601-0010" });

    const requirement = feature.requirements[0];
    expect(requirement.description).toBe("Refined.");
    expect(requirement.revision).toEqual({ revision: 4, lastEventId: "EVT-20260601-0009" });
    expect(requirement.acceptanceCriteria.map((criterion) => criterion.id)).toEqual(["AC-001", "AC-002"]);

    const [tested, untested] = requirement.acceptanceCriteria;
    expect(tested.tests).toEqual([
      {
        kind: "test",
        id: "TEST-001",
        description: null,
        filePath: "tests/a.test.ts",
        testName: "covers the first criterion",
        revision: { revision: 1, lastEventId: "EVT-20260601-0008" },
        changes: [
          {
            eventId: "EVT-20260601-0008",
            eventType: "TestCreated",
            occurredAt: "2026-06-01T10:07:00.000Z",
            actor: { type: "agent", id: "test" },
            summary: "Test created",
            detail: "covers the first criterion (tests/a.test.ts)",
          },
        ],
      },
    ]);
    expect(untested.tests).toEqual([]);
  });

// AC: AC-039
  it("produces a plain JSON-serialisable document", () => {
    const events = sampleEvents();
    const model = buildProjectionViewModel(replayEvents(events), events);

    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

// AC: AC-055
  it("includes a description of every capability and feature status", () => {
    const events = sampleEvents();
    const { glossary } = buildProjectionViewModel(replayEvents(events), events);

    expect(Object.keys(glossary.capabilityStatuses).sort()).toEqual([...CAPABILITY_STATUSES].sort());
    expect(Object.keys(glossary.featureStatuses).sort()).toEqual([...FEATURE_STATUSES].sort());
    for (const description of [...Object.values(glossary.capabilityStatuses), ...Object.values(glossary.featureStatuses)]) {
      expect(description.trim().length).toBeGreaterThan(10);
    }
  });

// AC: AC-056
  it("describes each change from the affected entity's point of view", () => {
    const events = sampleEvents();
    const model = buildProjectionViewModel(replayEvents(events), events);
    const feature = model.capabilities[0].features[0];
    const requirement = feature.requirements[0];

    // Newest first, with event metadata.
    expect(feature.changes.map((change) => change.summary)).toEqual([
      "Status changed to In delivery",
      "Requirement REQ-001 added",
      "Feature added",
    ]);
    expect(feature.changes[0]).toEqual({
      eventId: "EVT-20260601-0010",
      eventType: "FeatureStatusChanged",
      occurredAt: "2026-06-01T10:09:00.000Z",
      actor: { type: "agent", id: "test" },
      summary: "Status changed to In delivery",
      detail: "Started.",
    });

    expect(requirement.changes.map((change) => [change.summary, change.detail])).toEqual([
      ["Description changed", "Refined."],
      ["Acceptance criterion AC-001 added", "First criterion."],
      ["Acceptance criterion AC-002 added", "Second criterion."],
      ["Requirement added", "Original."],
    ]);
    expect(requirement.acceptanceCriteria[0].changes.map((change) => change.summary)).toEqual([
      "Test TEST-001 created",
      "Acceptance criterion added",
    ]);
  });

// AC: AC-057
  it("keeps each changelog consistent with the entity's derived revision", () => {
    const events = sampleEvents();
    expectChangelogsMatchRevisions(buildProjectionViewModel(replayEvents(events), events));
  });

// AC: AC-057
  it("keeps every changelog in the repository's own event stream consistent with derived revisions", async () => {
    const validation = await validateEvents(path.resolve(process.cwd(), "product-events"));
    expect(validation.errors).toEqual([]);

    expectChangelogsMatchRevisions(buildProjectionViewModel(replayEvents(validation.events), validation.events));
  });
});

function expectChangelogsMatchRevisions(model: ProjectionViewModel): void {
  let checked = 0;
  const visit = (entity: EntityView) => {
    expect(entity.revision, entity.id).not.toBeNull();
    expect(entity.changes, entity.id).toHaveLength(entity.revision!.revision);
    expect(entity.changes[0].eventId, entity.id).toBe(entity.revision!.lastEventId);
    const times = entity.changes.map((change) => `${change.occurredAt} ${change.eventId}`);
    expect(times, `${entity.id} newest first`).toEqual([...times].sort().reverse());
    checked += 1;
    childrenOf(entity, model).forEach(visit);
  };
  visit(model.product);
  expect(checked).toBeGreaterThan(1);
}






