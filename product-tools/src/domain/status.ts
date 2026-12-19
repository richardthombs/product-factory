export const FEATURE_STATUSES = [
  "active",
  "proposed",
  "defining",
  "implementation_ready",
  "in_delivery",
  "implemented",
  "evolving",
  "deprecated",
] as const;

/**
 * Not a recorded status. A feature is shown as verified when its recorded
 * status is implemented and test results show all of its acceptance criteria passing.
 */
export const DERIVED_VERIFIED_STATUS = "verified" as const;

export const VERIFIED_FEATURE_DESCRIPTION =
  "Implemented, and every one of its acceptance criteria is passing according to the latest test results. This is worked out from test results, not recorded.";

export const CAPABILITY_STATUSES = [
  "active",
  "proposed",
  "shaping",
  "scoped",
  "partially_delivered",
  "delivered",
  "evolving",
  "deprecated",
] as const;

export type FeatureStatus = typeof FEATURE_STATUSES[number];
export type CapabilityStatus = typeof CAPABILITY_STATUSES[number];

/** Plain-English meaning of each feature status, for people reading the model. */
export const FEATURE_STATUS_DESCRIPTIONS: Record<FeatureStatus, string> = {
  active: "Part of the product, with no particular readiness recorded. New features start here.",
  proposed: "Suggested but not yet agreed. Its scope and requirements may still change completely.",
  defining: "Agreed in principle. Its requirements and acceptance criteria are still being written or reviewed.",
  implementation_ready: "Its requirements and acceptance criteria are agreed and complete enough to start building.",
  in_delivery: "Being built.",
  implemented: "Built, with test scenarios for its acceptance criteria. Shown as Verified while test results show all of them passing.",
  evolving: "Already implemented, and now being extended or changed.",
  deprecated: "No longer part of the product's direction. Kept so its history is not lost.",
};

/** Plain-English meaning of each capability status, for people reading the model. */
export const CAPABILITY_STATUS_DESCRIPTIONS: Record<CapabilityStatus, string> = {
  active: "Part of the product, with no particular maturity recorded. New capabilities start here.",
  proposed: "A suggested area of value that has not yet been agreed.",
  shaping: "An agreed area of value whose boundaries and first features are still being worked out.",
  scoped: "Its boundaries and first features are defined.",
  partially_delivered: "Some of its features have been delivered.",
  delivered: "All of its planned features have been delivered.",
  evolving: "Already delivered, and now being extended or changed.",
  deprecated: "No longer part of the product's direction. Kept so its history is not lost.",
};

export const DEFAULT_FEATURE_STATUS: FeatureStatus = "active";
export const DEFAULT_CAPABILITY_STATUS: CapabilityStatus = "active";
