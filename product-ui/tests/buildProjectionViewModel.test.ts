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
import { rm } from "node:fs/promises";
import { createSampleEventStore } from "../../product-tools/tests/helpers/sampleEventStore.js";
import { projectTestResults } from "../../product-tools/src/testResults/projectResults.js";
import type { GitFacts } from "../../product-tools/src/testResults/gitFacts.js";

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
  it("builds a nested projection view model with derived revisions and linked tests [TEST-043] [TEST-044]", () => {
    const events = sampleEvents();
    const model = buildProjectionViewModel(replayEvents(events), events, {
      branch: "main",
      generatedAt: "2026-06-01T11:00:00.000Z",
    });

    expect(model.schemaVersion).toBe(2);
    expect(model.source).toEqual({
      branch: "main",
      commit: null,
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
        // Built without test results, so the test has never run.
        results: [{ platform: null, lastResult: null, lastPassed: null, failingSince: null, skippedSince: null, runningSince: null, stale: false }],
        testStatus: { coverage: "covered", platforms: [{ platform: null, result: "never_run", status: "never_run", stale: false, flaky: false, skipped: false, running: false }] },
      },
    ]);
    expect(untested.tests).toEqual([]);
    // Built without test results and without declared platforms, so the test has never run anywhere: one entry, no platform.
    const neverRunAnywhere = { platform: null, result: "never_run", status: "never_run", stale: false, flaky: false, skipped: false, running: false };
    expect(tested.tests[0].testStatus).toEqual({ coverage: "covered", platforms: [neverRunAnywhere] });
    expect(tested.testStatus).toEqual({ coverage: "covered", platforms: [neverRunAnywhere] });
    expect(untested.testStatus).toEqual({ coverage: "no_tests", platforms: [] });
    // AC-001 has a test, AC-002 has none.
    expect(requirement.testStatus).toEqual({ coverage: "partial_coverage", platforms: [{ ...neverRunAnywhere, status: "partial_coverage" }] });
    expect(requirement.testStatusCounts).toEqual([{ platform: null, counts: { passed: 0, failed: 0, incomplete: 0, never_run: 1, no_tests: 1 } }]);
    expect(model.product.testStatus.coverage).toBe("partial_coverage");
    expect(model.testResults).toMatchObject({ received: false, runCount: 0, orphans: [] });
  });

  it("produces a plain JSON-serialisable document [TEST-049]", () => {
    const events = sampleEvents();
    const model = buildProjectionViewModel(replayEvents(events), events);

    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  it("includes a description of every capability and feature status [TEST-054]", () => {
    const events = sampleEvents();
    const { glossary } = buildProjectionViewModel(replayEvents(events), events);

    expect(Object.keys(glossary.capabilityStatuses).sort()).toEqual([...CAPABILITY_STATUSES].sort());
    expect(Object.keys(glossary.featureStatuses).sort()).toEqual([...FEATURE_STATUSES].sort());
    for (const description of [...Object.values(glossary.capabilityStatuses), ...Object.values(glossary.featureStatuses)]) {
      expect(description.trim().length).toBeGreaterThan(10);
    }
  });

  it("describes each change from the affected entity's point of view [TEST-056]", () => {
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

  it("keeps each changelog consistent with the entity's derived revision [TEST-057]", () => {
    const events = sampleEvents();
    expectChangelogsMatchRevisions(buildProjectionViewModel(replayEvents(events), events));
  });

  it("keeps every changelog consistent with derived revisions in an event stream that uses every event type [TEST-058]", async () => {
    const store = await createSampleEventStore("changelog-sample-");
    try {
      const validation = await validateEvents(store.eventsRoot);
      expect(validation.errors).toEqual([]);

      const model = buildProjectionViewModel(replayEvents(validation.events), validation.events);
      expectChangelogsMatchRevisions(model);
      // A spot check against revisions worked out by hand.
      expect(model.capabilities[0].features[0].revision).toEqual({ revision: 5, lastEventId: "EVT-20260601-0021" });
    } finally {
      await rm(store.root, { recursive: true, force: true });
    }
  });

  it("works out how many commits ago each result was produced, or leaves it unknown when the commit is not reachable [TEST-110]", () => {
    const events = sampleEvents();
    const state = replayEvents(events);
    const reachable = "a".repeat(40);
    const unreachable = "b".repeat(40);
    const head = "c".repeat(40);
    const git: GitFacts = {
      headCommit: () => head,
      filesAtCommit: () => null,
      commitsBetween: (from, to) => (from === reachable && to === head ? 4 : null),
    };
    const run = (runId: string, commit: string, hour: string) => [
      { schema_version: 1 as const, type: "run_started" as const, run_id: runId, sequence: 1, occurred_at: `2026-06-02T${hour}:00:00.000Z`, commit, branch: "main", dirty: false, source: "local" as const },
      { schema_version: 1 as const, type: "test_finished" as const, run_id: runId, sequence: 2, occurred_at: `2026-06-02T${hour}:00:01.000Z`, test_id: "TEST-001", status: "passed" as const, duration_ms: 1 },
    ];
    const read = {
      events: [...run("run-1", reachable, "09"), ...run("run-2", unreachable, "10")].map((event, line) => ({ file: "x.jsonl", line, event })),
      problems: [],
      runs: new Map([["run-1", { runId: "run-1", file: "x.jsonl", modifiedAt: new Date(), importedFrom: null }], ["run-2", { runId: "run-2", file: "x.jsonl", modifiedAt: new Date(), importedFrom: null }]]),
      folderExists: true,
    };
    const testResults = projectTestResults({ read, state, productEvents: events, repoRoot: "", git });

    const model = buildProjectionViewModel(state, events, { testResults, git });
    const test = model.capabilities[0].features[0].requirements[0].acceptanceCriteria[0].tests[0];
    expect(model.source.commit).toBe(head);
    expect(test.results[0].lastResult).toMatchObject({ runId: "run-2", commit: unreachable, commitsAgo: null });
    expect(test.results[0].lastPassed).toMatchObject({ runId: "run-2" });

    // With only the reachable run, the distance is known.
    const onlyReachable = projectTestResults({ read: { ...read, events: read.events.slice(0, 2) }, state, productEvents: events, repoRoot: "", git });
    const reachableModel = buildProjectionViewModel(state, events, { testResults: onlyReachable, git });
    expect(reachableModel.capabilities[0].features[0].requirements[0].acceptanceCriteria[0].tests[0].results[0].lastResult).toMatchObject({ commitsAgo: 4 });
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










