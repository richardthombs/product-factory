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

export const PROJECTION_VIEW_MODEL_SCHEMA_VERSION = 1 as const;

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
};

export type AcceptanceCriterionView = {
  kind: "acceptance_criterion";
  id: string;
  text: string;
  revision: RevisionView | null;
  changes: ChangeView[];
  tests: TestView[];
};

export type RequirementView = {
  kind: "requirement";
  id: string;
  description: string;
  revision: RevisionView | null;
  changes: ChangeView[];
  acceptanceCriteria: AcceptanceCriterionView[];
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
};

export type ProductView = {
  kind: "product";
  id: string;
  name: string;
  description: string;
  revision: RevisionView | null;
  changes: ChangeView[];
};

export type ProjectionSourceView = {
  /** Current Git branch of the event store, or null when it cannot be determined. */
  branch: string | null;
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

/** Sentence-case label for a status value, for example "in_delivery" becomes "In delivery". */
export function formatStatusLabel(status: string): string {
  const words = status.replaceAll("_", " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
