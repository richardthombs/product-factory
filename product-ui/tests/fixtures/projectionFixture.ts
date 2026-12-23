import type {
  ChangeView,
  CoverageView,
  NodeTestStatusView,
  PlatformResultsView,
  PlatformTestStatusView,
  ProjectionViewModel,
} from "../../src/contract/projectionViewModel.js";

/** A node's tests on one platform; status follows from the counts, which default to zero. */
export function onPlatform(platform: string, counts: Partial<Omit<PlatformTestStatusView, "platform" | "status" | "total">>): PlatformTestStatusView {
  const full = { passed: 0, failed: 0, incomplete: 0, skipped: 0, needsRerun: 0, neverRun: 0, notApplicable: 0, ...counts };
  const total = full.passed + full.failed + full.incomplete + full.skipped + full.needsRerun + full.neverRun;
  const status = total === 0 ? "not_applicable" : full.passed === total ? "all_passed" : full.passed > 0 ? "some_passed" : "none_passed";
  return { platform, status, total, ...full };
}

/** A node's test status with results on the given platforms. */
export function nodeStatus(coverage: CoverageView, platforms: PlatformTestStatusView[] = []): NodeTestStatusView {
  return { coverage, neverRun: false, platforms };
}

/**
 * A node's test status in the fixture's words: No tests, or tests that have
 * never run on any platform, either covering every criterion or not.
 */
export function testStatus(status: "no_tests" | "never_run" | "partial_coverage"): NodeTestStatusView {
  if (status === "no_tests") {
    return { coverage: "no_tests", neverRun: false, platforms: [] };
  }
  return { coverage: status === "partial_coverage" ? "partial_coverage" : "covered", neverRun: true, platforms: [] };
}

/** Results of a test that has never run anywhere. */
export function neverRun(): PlatformResultsView[] {
  return [{ platform: null, excluded: false, lastResult: null, lastPassed: null, failingSince: null, skippedSince: null, runningSince: null, stale: false, invalidated: null }];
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
                deprecatedReason: null,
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
                    deprecatedReason: null,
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
                        excludedPlatforms: [],
                        deprecatedReason: null,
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
                    deprecatedReason: null,
                    revision: { revision: 1, lastEventId: "EVT-20260601-0006" },
                    changes: [
                      change(6, "AcceptanceCriterionAdded", "Acceptance criterion added", "Given exported Markdown, when viewed, then headings are preserved."),
                    ],
                    tests: [],
                    testStatus: testStatus("no_tests"),
                  },
                ],
                testStatus: testStatus("partial_coverage"),
              },
            ],
            testStatus: testStatus("partial_coverage"),
          },
        ],
        testStatus: testStatus("partial_coverage"),
      },
    ],
    testResults: { received: false, runCount: 0, folder: "test-events", unreadableLines: 0, orphans: [], declaredPlatforms: [], recordedPlatforms: [], ignoredRunCount: 0 },
  };
}



