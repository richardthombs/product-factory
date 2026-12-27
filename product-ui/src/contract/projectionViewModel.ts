// SPDX-License-Identifier: GPL-3.0-or-later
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
//
// The package ships this module as "@richardthombs/product-factory/contract", so consumers get the
// same view-model types and schema version the review UI is built against, with no duplication.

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
  /** Platforms the scenario does not apply to. Empty when it applies to every platform. */
  excludedPlatforms: string[];
  /** Why it was deprecated, when it is; otherwise null. */
  deprecatedReason: string | null;
  revision: RevisionView | null;
  /** Newest first. */
  changes: ChangeView[];
  /** What the test code last reported for this scenario, on each platform. */
  results: PlatformResultsView[];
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
  /** Set when the scenario or its acceptance criterion was reworded after the last result, which then needs a re-run to count. */
  invalidated: { at: string; productEventId: string } | null;
};

/**
 * A test's results on one platform, from that platform's runs alone. Platform
 * null appears only when no platforms are declared, for a test that has no
 * results on any platform.
 */
export type PlatformResultsView = TestResultsView & {
  platform: string | null;
  /** True when the scenario does not apply to this platform; any results reported there are ignored. */
  excluded: boolean;
};

/** Words used for a single test's outcome and for coverage. */
export const TEST_STATUSES = ["failed", "incomplete", "partial_coverage", "no_tests", "never_run", "passed"] as const;
export type TestStatus = (typeof TEST_STATUSES)[number];

/** A single test's latest outcome on one platform. Only passed counts as a pass; not applicable does not count. */
export type TestOutcomeView = "passed" | "failed" | "incomplete" | "skipped" | "needs_rerun" | "never_run" | "not_applicable";

/** Whether the acceptance criteria beneath a node have tests. The same on every platform. */
export type CoverageView = "no_tests" | "partial_coverage" | "covered";

/** All, some or none of the tests beneath a node passed on a platform (green, yellow or red), or none applies to it (grey). */
export type PlatformStatusView = "all_passed" | "some_passed" | "none_passed" | "not_applicable";

/**
 * A node's tests on one platform, counted by their latest outcome there.
 * Platforms are never combined. The counts are for tooltips and screen
 * readers; the page shows only the platform's icon in the status's colour.
 */
export type PlatformTestStatusView = {
  platform: string;
  status: PlatformStatusView;
  /** Every test beneath the node that applies to this platform, whether or not it ran there. */
  total: number;
  passed: number;
  failed: number;
  incomplete: number;
  skipped: number;
  /** Tests whose last result no longer counts, because they or their acceptance criterion were reworded since. */
  needsRerun: number;
  neverRun: number;
  /** Tests beneath the node excluded from this platform. They are not in the total. */
  notApplicable: number;
};

export type NodeTestStatusView = {
  coverage: CoverageView;
  /** True when there are tests beneath the node but none has a result on any platform. Only without declared platforms. */
  neverRun: boolean;
  /** One entry for each platform the node is counted on. Empty when there are no tests beneath it, or none has run anywhere. */
  platforms: PlatformTestStatusView[];
};

export type OrphanResultView = {
  /** A TEST id that test code reported but the product model does not contain. */
  testId: string;
  results: PlatformResultsView[];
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
  /** Platforms declared in the repository's configuration, in its order. Empty when none are declared. */
  declaredPlatforms: string[];
  /** Platforms that runs recorded, with "unrecorded" for runs that recorded none. */
  recordedPlatforms: string[];
  /** Runs on platforms that are not declared, which count towards no result. */
  ignoredRunCount: number;
};

export type AcceptanceCriterionView = {
  kind: "acceptance_criterion";
  id: string;
  text: string;
  /** Why it was deprecated, when it is; otherwise null. */
  deprecatedReason: string | null;
  revision: RevisionView | null;
  changes: ChangeView[];
  tests: TestView[];
  testStatus: NodeTestStatusView;
};

export type RequirementView = {
  kind: "requirement";
  id: string;
  description: string;
  /** Why it was deprecated, when it is; otherwise null. */
  deprecatedReason: string | null;
  revision: RevisionView | null;
  changes: ChangeView[];
  acceptanceCriteria: AcceptanceCriterionView[];
  testStatus: NodeTestStatusView;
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
};

export type ProductView = {
  kind: "product";
  id: string;
  name: string;
  description: string;
  revision: RevisionView | null;
  changes: ChangeView[];
  testStatus: NodeTestStatusView;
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
  /** Briefs for pieces of delivery work, outside the product tree, in id order. Absent from documents that predate them. */
  workPackages?: WorkPackageView[];
  /** What the current branch changed since it left its base branch. Absent when it was not worked out. */
  branchDelta?: BranchDeltaView;
  /** The todo list, from the todo events, which are kept apart from the product events. Absent from documents that predate it. */
  todos?: TodoListView;
  /** Whether the page may add and change todos, which the review server allows only on a loopback address. Absent means it may not. */
  todoChangesAllowed?: boolean;
};

/** The commands the review page can run on the todo list, each at /api/todos/ followed by its name. */
export const TODO_COMMANDS = ["add-todo", "change-todo", "complete-todo", "reopen-todo", "drop-todo", "recover-todo"] as const;
export type TodoCommandName = (typeof TODO_COMMANDS)[number];

/** Where a todo is: still to do, done, or dropped without being done. */
export type TodoStatusView = "open" | "done" | "dropped";

/** A reminder kept outside the product model. */
export type TodoView = {
  id: string;
  title: string;
  /** The body as Markdown, for editing; absent when the todo has none. */
  body?: string;
  /**
   * The body as HTML, made on the server with raw HTML switched off, so it is
   * safe to insert as it is; absent when the todo has no body.
   */
  bodyHtml?: string;
  status: TodoStatusView;
  addedAt: string;
  changedAt: string;
};

/** The todo list in id order, or the problems that stop it being read. Invalid todo events never stop the product model being shown. */
export type TodoListView = { status: "ok"; todos: TodoView[] } | { status: "invalid"; errors: ProjectionValidationError[] };

/** How an entity, work package or deliverable changed on the branch. Only a work package can be delivered. */
export type BranchDeltaChangeView = "added" | "changed" | "moved" | "deprecated" | "status_changed" | "delivered";

/** A deliverable the branch changed. */
export type BranchDeltaDeliverableView = {
  id: string;
  name: string;
  deliverableKind: string;
  /** How the branch changed it, in this order: added, changed, moved, deprecated, status changed. */
  changes: BranchDeltaChangeView[];
  /** The status the branch gave it, when its status changed. */
  status: string | null;
  /** Which of its name, description and done-when changed: "name", "description", "done_when". */
  changedParts: string[];
  /** Criteria the branch added to it, removed from it, or brought up to date in it, in id order. */
  criteriaAdded: string[];
  criteriaRemoved: string[];
  criteriaUpdated: string[];
  /** The work package it was in at the merge-base, when the branch moved it. */
  movedFrom: string | null;
};

/** A work package the branch changed, or one shown because a deliverable in it changed. */
export type BranchDeltaWorkPackageView = {
  id: string;
  name: string;
  /** How the branch changed it, in this order: added, changed, delivered. Empty when it is shown only for its deliverables. */
  changes: BranchDeltaChangeView[];
  /** Which of its name, brief, size, dependencies and context changed: "name", "brief", "size", "dependencies", "context". */
  changedParts: string[];
  deliverables: BranchDeltaDeliverableView[];
};

/** An entity the branch changed, or a parent shown so its changed children have context. */
export type BranchDeltaEntityView = {
  kind: EntityKind;
  id: string;
  /** Its name, or its description or text when it has no name, as it is on the branch. */
  title: string;
  /** How the branch changed it, in this order: added, changed, moved, deprecated, status changed. Empty for a parent shown only as context. */
  changes: BranchDeltaChangeView[];
  /** The status the branch gave it, when its status changed. */
  status: string | null;
  /** What it was at the merge-base; null when the branch added it. */
  before: BranchDeltaVersionView | null;
  /** What it is on the branch. */
  after: BranchDeltaVersionView;
  /** Why the branch deprecated it, when it did. */
  deprecatedReason: string | null;
  children: BranchDeltaEntityView[];
};

/** Whether a branch's events apply on top of its base branch's latest commit, and if not, why. */
export type BranchDeltaReconciliationView =
  | { status: "clean"; baseCommit: string }
  | { status: "conflicts"; baseCommit: string; conflicts: BranchDeltaConflictView[] }
  /** It could not be checked, for example because the base branch's events could not be read. */
  | { status: "unavailable"; message: string };

/** One branch event that does not apply on top of the base branch. */
export type BranchDeltaConflictView = {
  /** The branch event, and its type. */
  eventId: string;
  eventType: string;
  /** The entity the conflict is on, such as acceptance_criterion and AC-001. */
  entityType: string;
  entityId: string;
  /** For a stale revision: what the branch event expected, and what the base branch has. Null for a broken rule. */
  expectedRevision: number | null;
  actualRevision: number | null;
  /** For a broken rule, the rule in words. Null for a stale revision. */
  rule: string | null;
  /** The base branch's events that changed the entity after the revision the branch expected, oldest first. */
  baseEvents: Array<{ id: string; type: string; occurredAt: string }>;
};

/** An entity as it was at one point: its name, if it has one, its description or text, and its parent. */
export type BranchDeltaVersionView = {
  name: string | null;
  /** A description, or an acceptance criterion's text. */
  text: string;
  /** The entity it was under, with its name, description or text; null for the product and capabilities. */
  parent: { id: string; title: string } | null;
};

/** The net product change on the current branch since it left its base branch. */
export type BranchDeltaView =
  | {
      status: "ok";
      /** The branch compared with, such as origin/main. */
      baseBranch: string;
      /** The commit where the current branch left the base branch. */
      mergeBase: string;
      /** How many events the branch has that the merge-base had not, including those for work packages. */
      eventCount: number;
      /** The changed entities under their parents, from the product or capabilities down. Empty when the branch changed nothing in the product. */
      entities: BranchDeltaEntityView[];
      /** The work packages the branch changed, or changed deliverables in, in id order. Absent from documents that predate them. */
      workPackages?: BranchDeltaWorkPackageView[];
      /** Whether the branch's events apply on top of the base branch's latest commit. Absent from documents that predate it. */
      reconciliation?: BranchDeltaReconciliationView;
    }
  /** None of the branches looked for exists. */
  | { status: "no_base"; lookedFor: string[] }
  /** The delta could not be worked out, for example outside a Git repository. */
  | { status: "unavailable"; message: string };

/** An acceptance criterion as recorded at one revision. */
export type CriterionSnapshotView = {
  revision: number;
  text: string;
  deprecatedReason: string | null;
};

/** A test run used as evidence that a deliverable is done. */
export type EvidenceRunView = {
  runId: string;
  /** "local", or the name of the source it was imported from. */
  source: string;
  platform: string | null;
  commit: string | null;
  /** True when the run had uncommitted changes. */
  dirty: boolean;
};

export type DeliveryEvidenceView = {
  commit: string | null;
  runs: EvidenceRunView[];
};

/** An acceptance criterion in a criteria deliverable. */
export type PlannedCriterionView = {
  acceptanceCriterionId: string;
  /** What is to happen to its behaviour: add, change, remove, none or unknown. */
  change: string;
  /** Its text, or whether it is deprecated, now differs from the target. */
  outOfDate: boolean;
  /**
   * Where the work starts from: unknown, the merge-base with a base branch, or
   * what a delivered deliverable recorded. baseBranch and commit are set only
   * for a merge-base, deliverableId and workPackageId only for delivered work;
   * criterion is null when unknown or when it did not exist.
   */
  starting: {
    source: string;
    baseBranch: string | null;
    commit: string | null;
    deliverableId: string | null;
    workPackageId: string | null;
    criterion: CriterionSnapshotView | null;
  };
  target: CriterionSnapshotView;
};

export type DeliverableView = {
  kind: "deliverable";
  id: string;
  workPackageId: string;
  /** criteria, task or owner_action. */
  deliverableKind: string;
  name: string;
  description: string;
  /** What done means, for a task or an owner action. */
  doneWhen: string | null;
  /** not_started, in_progress or done. */
  status: string;
  /** Why its status was last set, when a reason was given. */
  statusReason: string | null;
  /** What showed it was done, while it is done. */
  evidence: DeliveryEvidenceView | null;
  /** Why it was deprecated, when it is; a deprecated deliverable no longer counts. Otherwise null. */
  deprecatedReason: string | null;
  /** Worked out from the current results of the tests under its criteria; no tests for a task or an owner action. */
  testStatus: NodeTestStatusView;
  outOfDate: boolean;
  revision: RevisionView | null;
  changes: ChangeView[];
  /** Empty unless it is a criteria deliverable. */
  criteria: PlannedCriterionView[];
};

export type WorkPackageView = {
  kind: "work_package";
  id: string;
  name: string;
  /** Markdown. */
  brief: string;
  /**
   * The brief as HTML, made on the server with raw HTML switched off, so it is
   * safe to put into the page as it is.
   */
  briefHtml: string;
  size: string | null;
  /** Worked out from its deliverables that are not deprecated: not_started, in_progress or done; or delivered once recorded. */
  status: string;
  /** The commit and runs recorded when it was delivered; null until then. */
  evidence: DeliveryEvidenceView | null;
  /** Worked out from the current results of the tests under all its deliverables' criteria. */
  testStatus: NodeTestStatusView;
  dependsOn: string[];
  context: string[];
  outOfDate: boolean;
  revision: RevisionView | null;
  changes: ChangeView[];
  deliverables: DeliverableView[];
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
    case "unrecorded":
      return "Unrecorded platform";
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

