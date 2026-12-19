import type {
  ChangeView,
  NodeTestStatusView,
  PlatformResultsView,
  PlatformTestStatusCountsView,
  PlatformTestStatusView,
  ProjectionViewModel,
  TestStatus,
  TestStatusCountsView,
} from "../../src/contract/projectionViewModel.js";

export type StatusLabels = Partial<Pick<PlatformTestStatusView, "stale" | "flaky" | "skipped" | "running">>;

/**
 * A node's test status with one result: on no particular platform unless one
 * is given. No tests and Partial coverage set the coverage; a partially
 * covered node's tested criteria have never run.
 */
export function testStatus(status: TestStatus, labels: StatusLabels = {}, platform: string | null = null): NodeTestStatusView {
  if (status === "no_tests") {
    return { coverage: "no_tests", platforms: [] };
  }
  return {
    coverage: status === "partial_coverage" ? "partial_coverage" : "covered",
    platforms: [platformStatus(status === "partial_coverage" ? "never_run" : status, labels, platform)],
  };
}

/** One platform's entry in a node's test status. */
export function platformStatus(result: PlatformTestStatusView["result"], labels: StatusLabels = {}, platform: string | null = null): PlatformTestStatusView {
  return { platform, result, status: result, stale: false, flaky: false, skipped: false, running: false, ...labels };
}

/** Acceptance criteria counted by test status, with no platform; unspecified statuses are zero. */
export function statusCounts(counts: Partial<TestStatusCountsView> = {}, platform: string | null = null): PlatformTestStatusCountsView[] {
  return [{ platform, counts: { passed: 0, failed: 0, incomplete: 0, never_run: 0, no_tests: 0, ...counts } }];
}

/** Results of a test that has never run anywhere. */
export function neverRun(): PlatformResultsView[] {
  return [{ platform: null, lastResult: null, lastPassed: null, failingSince: null, skippedSince: null, runningSince: null, stale: false }];
}

function change(eventNumber: number, eventType: string, summary: string, detail: string | null = null): ChangeView {
  const id = String(eventNumber).padStart(4, "0");
  return {
    eventId: `EVT-20260601-${id}`,
    eventType,
    occurredAt: `2026-06-01T10:${String(eventNumber).padStart(2, "0")}:00.000Z`,
    actor: { type: "agent", id: "fixture_author" },
    summary,
    detail,
  };
}

/**
 * A small, hand-written projection view model. Renderer tests use this instead
 * of the server so that they prove the components need nothing but the document.
 * Each entity's changelog is newest first and its length matches its revision.
 */
export function createProjectionFixture(): ProjectionViewModel {
  return {
    schemaVersion: 2,
    generatedAt: "2026-06-01T12:00:00.000Z",
    source: {
      branch: "feature/example",
      eventCount: 9,
      lastEventId: "EVT-20260601-0009",
      lastOccurredAt: "2026-06-01T10:09:00.000Z",
    },
    glossary: {
      capabilityStatuses: {
        active: "Fixture meaning of active capabilities.",
        shaping: "Fixture meaning of shaping: boundaries still being worked out.",
      },
      featureStatuses: {
        active: "Fixture meaning of active features.",
        in_delivery: "Fixture meaning of in delivery: being built.",
      },
    },
    product: {
      kind: "product",
      id: "PROD-001",
      name: "Example Product",
      description: "A product used to test the review UI.",
      revision: { revision: 1, lastEventId: "EVT-20260601-0001" },
      changes: [change(1, "ProductCreated", "Product created", "Example Product")],
      testStatus: testStatus("partial_coverage"),
      testStatusCounts: statusCounts({ never_run: 1, no_tests: 1 }),
    },
    capabilities: [
      {
        kind: "capability",
        id: "CAP-001",
        name: "Export documents",
        description: "Lets users export product documents.",
        status: "shaping",
        statusReason: "Scope still under discussion.",
        revision: { revision: 3, lastEventId: "EVT-20260601-0008" },
        changes: [
          change(8, "CapabilityStatusChanged", "Status changed to Shaping", "Scope still under discussion."),
          change(3, "FeatureAdded", "Feature FEAT-001 added", "Export to Markdown"),
          change(2, "CapabilityAdded", "Capability added", "Export documents"),
        ],
        features: [
          {
            kind: "feature",
            id: "FEAT-001",
            name: "Export to Markdown",
            description: "Exports requirements as Markdown.",
            status: "in_delivery",
            statusReason: "Implementation started.",
            deprecatedReason: null,
            revision: { revision: 3, lastEventId: "EVT-20260601-0009" },
            changes: [
              change(9, "FeatureStatusChanged", "Status changed to In delivery", "Implementation started."),
              change(4, "RequirementAdded", "Requirement REQ-001 added", "The system shall export requirements as Markdown."),
              change(3, "FeatureAdded", "Feature added", "Export to Markdown"),
            ],
            requirements: [
              {
                kind: "requirement",
                id: "REQ-001",
                description: "The system shall export requirements as Markdown.",
                revision: { revision: 3, lastEventId: "EVT-20260601-0006" },
                changes: [
                  change(6, "AcceptanceCriterionAdded", "Acceptance criterion AC-002 added", "Given exported Markdown, when viewed, then headings are preserved."),
                  change(5, "AcceptanceCriterionAdded", "Acceptance criterion AC-001 added", "Given requirements, when exported, then Markdown is returned."),
                  change(4, "RequirementAdded", "Requirement added", "The system shall export requirements as Markdown."),
                ],
                acceptanceCriteria: [
                  {
                    kind: "acceptance_criterion",
                    id: "AC-001",
                    text: "Given requirements, when exported, then Markdown is returned.",
                    revision: { revision: 2, lastEventId: "EVT-20260601-0007" },
                    changes: [
                      change(7, "TestCreated", "Test TEST-001 linked", "exports requirements as markdown"),
                      change(5, "AcceptanceCriterionAdded", "Acceptance criterion added", "Given requirements, when exported, then Markdown is returned."),
                    ],
                    tests: [
                      {
                        kind: "test",
                        id: "TEST-001",
                        // A test created before scenarios had descriptions.
                        description: null,
                        filePath: "tests/export.test.ts",
                        testName: "exports requirements as markdown",
                        revision: { revision: 1, lastEventId: "EVT-20260601-0007" },
                        changes: [
                          change(7, "TestCreated", "Test linked", "exports requirements as markdown (tests/export.test.ts)"),
                        ],
                        results: neverRun(),
                        testStatus: testStatus("never_run"),
                      },
                    ],
                    testStatus: testStatus("never_run"),
                  },
                  {
                    kind: "acceptance_criterion",
                    id: "AC-002",
                    text: "Given exported Markdown, when viewed, then headings are preserved.",
                    revision: { revision: 1, lastEventId: "EVT-20260601-0006" },
                    changes: [
                      change(6, "AcceptanceCriterionAdded", "Acceptance criterion added", "Given exported Markdown, when viewed, then headings are preserved."),
                    ],
                    tests: [],
                    testStatus: testStatus("no_tests"),
                  },
                ],
                testStatus: testStatus("partial_coverage"),
                testStatusCounts: statusCounts({ never_run: 1, no_tests: 1 }),
              },
            ],
            testStatus: testStatus("partial_coverage"),
            testStatusCounts: statusCounts({ never_run: 1, no_tests: 1 }),
          },
        ],
        testStatus: testStatus("partial_coverage"),
        testStatusCounts: statusCounts({ never_run: 1, no_tests: 1 }),
      },
    ],
    testResults: { received: false, runCount: 0, folder: "test-events", unreadableLines: 0, orphans: [], declaredPlatforms: [], recordedPlatforms: [], ignoredRunCount: 0 },
  };
}



