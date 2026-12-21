// SPDX-License-Identifier: GPL-3.0-or-later
import type { EventType } from "../schemas/events.js";

export type BranchDeltaChangeCategory =
  | "extend"
  | "refine"
  | "reshape"
  | "deprecate"
  | "verify"
  | "readiness";

export type BranchDeltaEntityRefs = {
  capability_ids: string[];
  feature_ids: string[];
  requirement_ids: string[];
  acceptance_criterion_ids: string[];
  test_ids: string[];
};

export type BranchDeltaEventReport = {
  event_id: string;
  event_type: EventType;
  file_path: string;
  occurred_at: string;
  entity_refs: BranchDeltaEntityRefs;
};

export type BranchDeltaSummary = {
  product_changed: number;
  capabilities_added: number;
  capabilities_changed: number;
  capabilities_status_changed: number;
  features_added: number;
  features_changed: number;
  features_moved: number;
  features_deprecated: number;
  features_status_changed: number;
  requirements_added: number;
  requirements_changed: number;
  requirements_moved: number;
  requirements_deprecated: number;
  acceptance_criteria_added: number;
  acceptance_criteria_changed: number;
  acceptance_criteria_moved: number;
  acceptance_criteria_deprecated: number;
  tests_added: number;
  tests_changed: number;
  tests_moved: number;
  tests_deprecated: number;
};

/** The values a change gave; a value that was not changed is left out. */
export type BranchDeltaNewValues = {
  name?: string;
  description?: string;
};

export type BranchDeltaChangedEntities = {
  product: {
    changed: Array<{ product_id: string } & BranchDeltaNewValues>;
  };
  capabilities: {
    added: Array<{ capability_id: string }>;
    changed: Array<{ capability_id: string } & BranchDeltaNewValues>;
    status_changed: Array<{ capability_id: string; status: string }>;
  };
  features: {
    added: Array<{ feature_id: string }>;
    changed: Array<{ feature_id: string } & BranchDeltaNewValues>;
    moved: Array<{ feature_id: string; from_capability_id: string | null; to_capability_id: string }>;
    deprecated: Array<{ feature_id: string; reason: string }>;
    status_changed: Array<{ feature_id: string; status: string }>;
  };
  requirements: {
    added: Array<{ requirement_id: string }>;
    changed: Array<{ requirement_id: string }>;
    moved: Array<{ requirement_id: string; from_feature_id: string | null; to_feature_id: string }>;
    deprecated: Array<{ requirement_id: string; reason: string }>;
  };
  acceptance_criteria: {
    added: Array<{ acceptance_criterion_id: string }>;
    changed: Array<{ acceptance_criterion_id: string }>;
    moved: Array<{ acceptance_criterion_id: string; from_requirement_id: string | null; to_requirement_id: string }>;
    deprecated: Array<{ acceptance_criterion_id: string; reason: string }>;
  };
  tests: {
    added: Array<{ test_id: string }>;
    changed: Array<{ test_id: string }>;
    moved: Array<{ test_id: string; from_acceptance_criterion_id: string | null; to_acceptance_criterion_id: string }>;
    deprecated: Array<{ test_id: string; reason: string }>;
  };
};

export type BranchDeltaImpactedEntities = {
  capability_ids: string[];
  feature_ids: string[];
  requirement_ids: string[];
  acceptance_criterion_ids: string[];
  test_ids: string[];
};

export type BranchDeltaTestContext = {
  test_id: string;
  /** Present when the branch moves the test scenario here from another acceptance criterion. */
  moved_from_acceptance_criterion_id?: string;
  /** Present when the branch deprecates the test scenario. */
  deprecated_reason?: string;
};

export type BranchDeltaAcceptanceCriterionContext = {
  acceptance_criterion_id: string;
  text: string;
  change_notes: string[];
  tests: BranchDeltaTestContext[];
};

export type BranchDeltaRequirementContext = {
  requirement_id: string;
  description: string;
  change_notes: string[];
  acceptance_criteria: BranchDeltaAcceptanceCriterionContext[];
};

export type BranchDeltaFeatureContext = {
  feature_id: string;
  feature_name: string;
  description: string;
  change_notes: string[];
  requirements: BranchDeltaRequirementContext[];
};

export type BranchDeltaCapabilityContext = {
  capability_id: string;
  capability_name: string;
  description: string;
  change_notes: string[];
  features: BranchDeltaFeatureContext[];
};

export type BranchDeltaProductContext = {
  product_id: string;
  product_name: string;
  description: string;
  change_notes: string[];
};

export type BranchDeltaContext = {
  /** The product, when the branch changes it; otherwise null. */
  product: BranchDeltaProductContext | null;
  capabilities: BranchDeltaCapabilityContext[];
};

export type BranchDeltaReport = {
  base_branch: string;
  current_branch: string;
  product_id: string;
  events_root: string;
  base_event_count: number;
  current_event_count: number;
  branch_only_event_count: number;
  summary: BranchDeltaSummary;
  change_categories: BranchDeltaChangeCategory[];
  branch_only_events: BranchDeltaEventReport[];
  changed_entities: BranchDeltaChangedEntities;
  impacted_entities: BranchDeltaImpactedEntities;
  contextual_changes: BranchDeltaContext;
};

export type BranchDeltaOptions = {
  baseBranch: string;
  eventsRoot?: string;
  cwd?: string;
};
