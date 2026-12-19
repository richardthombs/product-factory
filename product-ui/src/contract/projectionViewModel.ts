// The projection view model is the only input to the review UI renderer.
//
// It is a plain, JSON-serialisable representation of the product model projected
// from product events. It deliberately has no runtime dependencies so that the
// renderer can be reused outside this repository: anything that can produce a
// document of this shape (a server, a file, a test fixture) can drive the UI.
// The only runtime code here is small, pure formatting shared by producers and
// the renderer.
//
// Bump PROJECTION_VIEW_MODEL_SCHEMA_VERSION when making a breaking change.

export const PROJECTION_VIEW_MODEL_SCHEMA_VERSION = 2 as const;

export type EntityKind =
  | "product"
  | "capability"
  | "feature"
  | "requirement"
  | "acceptance_criterion"
  | "test";

/** Derived during replay: how many events have affected the entity, and the most recent one. */
export type RevisionView = {
  revision: number;
  lastEventId: string;
};

/** One event that affected an entity, described from that entity's point of view. */
export type ChangeView = {
  eventId: string;
  eventType: string;
  occurredAt: string;
  actor: { type: string; id: string };
  /** Short description, for example "Status changed to In delivery" or "Requirement REQ-021 added". */
  summary: string;
  /** Supporting text such as a new description, a reason or a test name. */
  detail: string | null;
};

/** Plain-English meanings of status values, supplied by whoever builds the document. */
export type GlossaryView = {
  capabilityStatuses: Record<string, string>;
  featureStatuses: Record<string, string>;
};

export type TestView = {
  kind: "test";
  id: string;
  /** What the test scenario checks. Null only for tests created before scenarios had descriptions. */
  description: string | null;
  /** Recorded only by tests created before scenarios had descriptions; otherwise null. */
  filePath: string | null;
  testName: string | null;
  revision: RevisionView | null;
  /** Newest first. */
  changes: ChangeView[];
  /** What the test code last reported for this scenario. */
  results: TestResultsView;
  testStatus: NodeTestStatusView;
};

/** One completed result of a test. Skipped and running outcomes are reported separately and never replace a result. */
export type TestResultView = {
  status: "passed" | "failed" | "incomplete";
  finishedAt: string;
  runId: string;
  commit: string | null;
  /** How many commits the checked-out commit is ahead of the result's commit, or null when it is not an ancestor or is unknown. */
  commitsAgo: number | null;
  branch: string | null;
  /** The run's working tree had uncommitted changes. */
  dirty: boolean;
  source: "local" | "ci" | null;
  durationMs: number;
  message: string | null;
  /** Passed only after a retry. */
  flaky: boolean;
  /** Operating system the run recorded, such as linux, or null if it recorded none. */
  platform: string | null;
  /** Name of the configured source the run was imported from, or null for a local run. */
  importedFrom: string | null;
};

/** A test's latest result on one platform. */
export type PlatformResultsView = {
  platform: string;
  lastResult: TestResultView | null;
  skippedSince: string | null;
  runningSince: string | null;
  stale: boolean;
};

export type TestResultsView = {
  /** Null when the test has never produced a pass, failure or incomplete result. */
  lastResult: TestResultView | null;
  lastPassed: TestResultView | null;
  /** When the current run of failures began. */
  failingSince: string | null;
  /** When every run since the last result began skipping the test. */
  skippedSince: string | null;
  /** When a run that has not finished started the test. */
  runningSince: string | null;
  /** The acceptance criterion changed after the commit the last result came from. */
  stale: boolean;
  /**
   * The latest result on each platform. Empty when every result came from one
   * platform. lastResult above is the worst of these.
   */
  platforms: PlatformResultsView[];
};

/**
 * Every node in the product tree has a test status, worked out from the tests
 * beneath it and never recorded. A test's comes from its last result; every
 * other node takes the worst of its children's. No tests means exactly zero
 * tests beneath the node; Partial coverage means some tests, but at least one
 * acceptance criterion without any.
 */
export const TEST_STATUSES = ["failed", "incomplete", "partial_coverage", "no_tests", "never_run", "passed"] as const;
export type TestStatus = (typeof TEST_STATUSES)[number];

export type NodeTestStatusView = {
  status: TestStatus;
  /** Labels carried up from any test beneath the node. */
  stale: boolean;
  flaky: boolean;
  skipped: boolean;
  running: boolean;
  /** Platforms on which recent runs skipped a test beneath the node. Empty when every result came from one platform. */
  skippedOn: string[];
  /** Expected platforms that a test beneath the node, with results elsewhere, has no result from. */
  notRunOn: string[];
};

/** How many acceptance criteria beneath a node have each test status. Deliberately not a percentage. */
export type TestStatusCountsView = Record<Exclude<TestStatus, "partial_coverage">, number>;

export type OrphanResultView = {
  /** A TEST id that test code reported but the product model does not contain. */
  testId: string;
  results: TestResultsView;
};

export type TestResultsSourceView = {
  /** True when at least one test run has been received. */
  received: boolean;
  runCount: number;
  /** Folder the results were read from, for setup instructions. */
  folder: string;
  /** Lines in the folder that could not be read and were skipped. */
  unreadableLines: number;
  orphans: OrphanResultView[];
  /** Operating systems that runs recorded, in display order. */
  platforms: string[];
  /** Platforms results are expected from, from the repository's configuration. */
  expectedPlatforms: string[];
};

export type AcceptanceCriterionView = {
  kind: "acceptance_criterion";
  id: string;
  text: string;
  revision: RevisionView | null;
  changes: ChangeView[];
  tests: TestView[];
  testStatus: NodeTestStatusView;
};

export type RequirementView = {
  kind: "requirement";
  id: string;
  description: string;
  revision: RevisionView | null;
  changes: ChangeView[];
  acceptanceCriteria: AcceptanceCriterionView[];
  testStatus: NodeTestStatusView;
  testStatusCounts: TestStatusCountsView;
};

export type FeatureView = {
  kind: "feature";
  id: string;
  name: string;
  description: string;
  status: string;
  statusReason: string | null;
  deprecatedReason: string | null;
  revision: RevisionView | null;
  changes: ChangeView[];
  requirements: RequirementView[];
  testStatus: NodeTestStatusView;
  testStatusCounts: TestStatusCountsView;
};

export type CapabilityView = {
  kind: "capability";
  id: string;
  name: string;
  description: string;
  status: string;
  statusReason: string | null;
  revision: RevisionView | null;
  changes: ChangeView[];
  features: FeatureView[];
  testStatus: NodeTestStatusView;
  testStatusCounts: TestStatusCountsView;
};

export type ProductView = {
  kind: "product";
  id: string;
  name: string;
  description: string;
  revision: RevisionView | null;
  changes: ChangeView[];
  testStatus: NodeTestStatusView;
  testStatusCounts: TestStatusCountsView;
};

export type ProjectionSourceView = {
  /** Current Git branch of the event store, or null when it cannot be determined. */
  branch: string | null;
  /** Checked-out commit, or null outside Git. */
  commit?: string | null;
  eventCount: number;
  lastEventId: string;
  lastOccurredAt: string;
};

export type ProjectionViewModel = {
  schemaVersion: typeof PROJECTION_VIEW_MODEL_SCHEMA_VERSION;
  generatedAt: string;
  source: ProjectionSourceView;
  glossary: GlossaryView;
  product: ProductView;
  capabilities: CapabilityView[];
  testResults: TestResultsSourceView;
};

export type EntityView =
  | ProductView
  | CapabilityView
  | FeatureView
  | RequirementView
  | AcceptanceCriterionView
  | TestView;

export type ProjectionValidationError = {
  path: string;
  message: string;
};

/** Response body of GET /api/projection. */
export type ProjectionResponse =
  | { status: "ok"; projection: ProjectionViewModel }
  | { status: "invalid"; errors: ProjectionValidationError[] };

/** Display name of a platform: Linux, Windows, macOS, or the name as recorded for other systems. */
export function formatPlatformName(platform: string): string {
  switch (platform) {
    case "linux":
      return "Linux";
    case "windows":
      return "Windows";
    case "macos":
      return "macOS";
    case "unknown":
      return "an unrecorded platform";
    default:
      return platform;
  }
}

/** "Linux", "Linux and macOS", "Linux, Windows and macOS". */
export function formatPlatformList(platforms: string[]): string {
  const names = platforms.map(formatPlatformName);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Sentence-case label for a status value, for example "in_delivery" becomes "In delivery". */
export function formatStatusLabel(status: string): string {
  const words = status.replaceAll("_", " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

