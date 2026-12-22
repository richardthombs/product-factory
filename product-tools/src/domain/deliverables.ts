// SPDX-License-Identifier: GPL-3.0-or-later
import type { CriterionSnapshot, CriterionStartingPoint, DeliverableCriterionState, ProductModelState } from "../projection/types.js";
import { deprecationOf } from "./deprecation.js";

/** A criterion snapshot as events record it. */
export type CriterionSnapshotPayload = { revision: number; text: string; deprecated_reason?: string };

/** A criterion's starting point as events record it. */
export type CriterionStartingPointPayload =
  | { source: "unknown" }
  | { source: "merge_base"; base_branch: string; commit: string; criterion?: CriterionSnapshotPayload };

/** What is to happen to a criterion's behaviour, from where the work starts to where it must get to. */
export type CriterionChange = "add" | "change" | "remove" | "none" | "unknown";

/** An acceptance criterion as it is now, in a given state: its revision, its text and why it is deprecated, if it is. */
export function currentCriterionSnapshot(state: ProductModelState, acceptanceCriterionId: string): CriterionSnapshotPayload | undefined {
  const criterion = state.acceptanceCriteria.get(acceptanceCriterionId);
  const revision = state.entityRevisions.acceptance_criterion.get(acceptanceCriterionId)?.revision;
  if (!criterion || revision === undefined) {
    return undefined;
  }
  const deprecation = deprecationOf(state, "acceptance_criterion", criterion.id);
  return {
    revision,
    text: criterion.text,
    ...(deprecation ? { deprecated_reason: deprecation.reason } : {}),
  };
}

export function snapshotFromPayload(payload: CriterionSnapshotPayload): CriterionSnapshot {
  return {
    revision: payload.revision,
    text: payload.text,
    ...(payload.deprecated_reason !== undefined ? { deprecatedReason: payload.deprecated_reason } : {}),
  };
}

export function snapshotToPayload(snapshot: CriterionSnapshot): CriterionSnapshotPayload {
  return {
    revision: snapshot.revision,
    text: snapshot.text,
    ...(snapshot.deprecatedReason !== undefined ? { deprecated_reason: snapshot.deprecatedReason } : {}),
  };
}

export function startingFromPayload(payload: CriterionStartingPointPayload): CriterionStartingPoint {
  return payload.source === "unknown"
    ? { source: "unknown" }
    : {
      source: "merge_base",
      baseBranch: payload.base_branch,
      commit: payload.commit,
      ...(payload.criterion !== undefined ? { criterion: snapshotFromPayload(payload.criterion) } : {}),
    };
}

export function startingToPayload(starting: CriterionStartingPoint): CriterionStartingPointPayload {
  return starting.source === "unknown"
    ? { source: "unknown" }
    : {
      source: "merge_base",
      base_branch: starting.baseBranch,
      commit: starting.commit,
      ...(starting.criterion !== undefined ? { criterion: snapshotToPayload(starting.criterion) } : {}),
    };
}

/** Whether two snapshots ask for the same behaviour: the same text, and both deprecated or neither. Revisions are not compared. */
export function sameBehaviour(a: { text: string; deprecatedReason?: string }, b: { text: string; deprecatedReason?: string }): boolean {
  return a.text === b.text && (a.deprecatedReason !== undefined) === (b.deprecatedReason !== undefined);
}

/**
 * What is to happen to a criterion's behaviour: removed when the target is
 * deprecated and the start was not; added when it did not exist at the start;
 * changed when its text differs; nothing when the start and target ask for the
 * same; unknown when the start is not known and the target is not deprecated.
 */
export function criterionChange(criterion: DeliverableCriterionState): CriterionChange {
  const targetDeprecated = criterion.target.deprecatedReason !== undefined;
  if (criterion.starting.source === "unknown") {
    return targetDeprecated ? "remove" : "unknown";
  }
  const start = criterion.starting.criterion;
  if (!start) {
    // Added and deprecated before it was ever built: nothing to do.
    return targetDeprecated ? "none" : "add";
  }
  if (targetDeprecated) {
    return start.deprecatedReason !== undefined ? "none" : "remove";
  }
  return start.text === criterion.target.text ? "none" : "change";
}

/** Whether the criterion's text, or whether it is deprecated, now differs from the target recorded for it. */
export function isCriterionOutOfDate(state: ProductModelState, criterion: DeliverableCriterionState): boolean {
  const current = currentCriterionSnapshot(state, criterion.acceptanceCriterionId);
  return current === undefined || !sameBehaviour(snapshotFromPayload(current), criterion.target);
}
