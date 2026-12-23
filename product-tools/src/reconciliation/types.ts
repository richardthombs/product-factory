// SPDX-License-Identifier: GPL-3.0-or-later
import type { EventType, EntityType } from "../schemas/events.js";

export type ReconciliationStatus = "clean" | "conflicts";
export type ReconciliationResolution = "manual_reconcile_required";

/** A branch event expected an entity at a revision the base branch has moved past. */
export type RevisionConflict = {
  event_id: string;
  event_type: EventType;
  file_path: string;
  entity_type: EntityType;
  entity_id: string;
  expected_revision: number;
  actual_revision: number;
  expected_last_entity_event_id?: string;
  actual_last_entity_event_id?: string;
  /** The base branch's events that changed the entity after the revision the branch expected, oldest first. */
  base_event_ids: string[];
  resolution: ReconciliationResolution;
};

/**
 * A branch event that would break a rule once applied on top of the base
 * branch, though every entity it expected is unchanged: for example adding an
 * acceptance criterion to a deliverable when the base branch has put it in another.
 */
export type RuleConflict = {
  event_id: string;
  event_type: EventType;
  file_path: string;
  entity_type: EntityType;
  entity_id: string;
  /** The rule broken, in words. */
  rule: string;
  resolution: ReconciliationResolution;
};

export type ReconciliationConflict = RevisionConflict | RuleConflict;

export function isRuleConflict(conflict: ReconciliationConflict): conflict is RuleConflict {
  return "rule" in conflict;
}

export type ReconciliationReport = {
  base_branch: string;
  current_branch: string;
  base_commit: string;
  product_id: string;
  events_root: string;
  base_event_count: number;
  current_event_count: number;
  branch_only_event_count: number;
  checked_event_count: number;
  clean_event_count: number;
  conflicting_event_count: number;
  status: ReconciliationStatus;
  clean_event_ids: string[];
  conflicts: ReconciliationConflict[];
  next_action: "none" | ReconciliationResolution;
};

export type ReconcileEventsOptions = {
  baseBranch: string;
  eventsRoot?: string;
  cwd?: string;
};
