// SPDX-License-Identifier: GPL-3.0-or-later
import type { CapabilityStatus, FeatureStatus } from "../domain/status.js";
import type { DeliverableKind, DeliverableStatus, DeliveryEvidence, EntityType, WorkPackageSize } from "../schemas/events.js";

export type ProductState = {
  id: string;
  name: string;
  description: string;
};

export type CapabilityState = {
  id: string;
  name: string;
  description: string;
  status: CapabilityStatus;
  statusReason?: string;
  featureIds: string[];
};

export type FeatureState = {
  id: string;
  capabilityId: string;
  name: string;
  description: string;
  status: FeatureStatus;
  statusReason?: string;
  deprecatedReason?: string;
  requirementIds: string[];
};

export type RequirementState = {
  id: string;
  featureId: string;
  description: string;
  acceptanceCriterionIds: string[];
  /** Set when the requirement is deprecated. */
  deprecatedReason?: string;
};

export type AcceptanceCriterionState = {
  id: string;
  requirementId: string;
  text: string;
  /** Set when the acceptance criterion is deprecated. */
  deprecatedReason?: string;
};

export type TestState = {
  id: string;
  acceptanceCriterionId: string;
  /** What the test scenario checks. Absent only for tests created before scenarios had descriptions. */
  description?: string;
  /** Recorded only by tests created before scenarios had descriptions. */
  filePath?: string;
  testName?: string;
  /** Platforms the scenario does not apply to. Absent when it applies to every platform. */
  excludedPlatforms?: string[];
  /** Set when the test scenario is deprecated. */
  deprecatedReason?: string;
};

export type EntityRevisionState = {
  entityType: EntityType;
  entityId: string;
  revision: number;
  lastEventId: string;
  /** Every event that affected the entity, oldest first. Its length always equals revision. */
  eventIds: string[];
};

export type EntityRevisionMap = {
  product: Map<string, EntityRevisionState>;
  capability: Map<string, EntityRevisionState>;
  feature: Map<string, EntityRevisionState>;
  requirement: Map<string, EntityRevisionState>;
  acceptance_criterion: Map<string, EntityRevisionState>;
  test: Map<string, EntityRevisionState>;
  work_package: Map<string, EntityRevisionState>;
  deliverable: Map<string, EntityRevisionState>;
};

/** A brief for one piece of delivery work. It sits outside the product model's tree. */
export type WorkPackageState = {
  id: string;
  name: string;
  /** Markdown. */
  brief: string;
  size?: WorkPackageSize;
  /** Work packages this one depends on, in id order. */
  dependsOn: string[];
  /** Work packages this one refers to for context, in id order. */
  context: string[];
  /** Its deliverables, in id order. */
  deliverableIds: string[];
  /** What showed it was delivered, once it is. A delivered work package and its deliverables are locked. */
  delivered?: DeliveryEvidence;
};

/** An acceptance criterion as recorded at one revision. */
export type CriterionSnapshot = {
  revision: number;
  text: string;
  deprecatedReason?: string;
};

/** Where the work on a criterion starts from: not known, or the criterion at the merge-base with a base branch, absent when it was not there. */
export type CriterionStartingPoint =
  | { source: "unknown" }
  | { source: "merge_base"; baseBranch: string; commit: string; criterion?: CriterionSnapshot }
  | { source: "delivered"; deliverableId: string; workPackageId: string; criterion: CriterionSnapshot };

/** An acceptance criterion in a criteria deliverable: where the work starts from and what it must reach. */
export type DeliverableCriterionState = {
  acceptanceCriterionId: string;
  starting: CriterionStartingPoint;
  target: CriterionSnapshot;
};

/** One deliverable of a work package. */
export type DeliverableState = {
  id: string;
  workPackageId: string;
  kind: DeliverableKind;
  name: string;
  description: string;
  /** What done means, for a task or an owner action. */
  doneWhen?: string;
  /** For a criteria deliverable, its criteria in id order; empty for other kinds. */
  criteria: DeliverableCriterionState[];
  /** How far it has got; not started until set otherwise. */
  status: DeliverableStatus;
  /** Why its status was last set, when a reason was given. */
  statusReason?: string;
  /** What showed it was done, while it is done. */
  evidence?: DeliveryEvidence;
  /** Why it was deprecated, when it is. A deprecated deliverable is kept, but nothing can change it and it no longer counts. */
  deprecatedReason?: string;
};

export type ProductModelState = {
  product: ProductState;
  capabilities: Map<string, CapabilityState>;
  features: Map<string, FeatureState>;
  requirements: Map<string, RequirementState>;
  acceptanceCriteria: Map<string, AcceptanceCriterionState>;
  tests: Map<string, TestState>;
  workPackages: Map<string, WorkPackageState>;
  deliverables: Map<string, DeliverableState>;
  entityRevisions: EntityRevisionMap;
};

export type ProjectionSummary = {
  eventCount: number;
  capabilityCount: number;
  featureCount: number;
  requirementCount: number;
  acceptanceCriterionCount: number;
  testCount: number;
  lastEventId: string;
  lastOccurredAt: string;
};
