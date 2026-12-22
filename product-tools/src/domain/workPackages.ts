// SPDX-License-Identifier: GPL-3.0-or-later
import type { ProductModelState } from "../projection/types.js";
import { WORK_PACKAGE_SIZES, type DeliverableStatus, type EntityType, type ProductEvent, type WorkPackageSize } from "../schemas/events.js";

/** Whether a value is one of the sizes a work package may have. */
export function isWorkPackageSize(value: string): value is WorkPackageSize {
  return (WORK_PACKAGE_SIZES as readonly string[]).includes(value);
}

/** The message given for a size that is not allowed, listing the sizes that are. */
export function sizeNotAllowedMessage(size: string): string {
  return `Size '${size}' is not allowed. Use one of: ${WORK_PACKAGE_SIZES.join(", ")}.`;
}

/**
 * The loop that making one work package depend on another would create, as the
 * work packages in order from the first back to itself, such as
 * [WP-001, WP-002, WP-003, WP-001]; or null when there would be no loop.
 * dependsOn gives, for each work package, the ones it already depends on.
 */
export function dependencyLoop(
  dependsOn: (workPackageId: string) => Iterable<string>,
  workPackageId: string,
  dependsOnId: string,
): string[] | null {
  if (workPackageId === dependsOnId) {
    return [workPackageId, workPackageId];
  }
  // Search from the new dependency for a way back to the work package that would depend on it.
  const visited = new Set<string>();
  const search = (current: string, trail: string[]): string[] | null => {
    if (current === workPackageId) {
      return trail;
    }
    if (visited.has(current)) {
      return null;
    }
    visited.add(current);
    for (const next of [...dependsOn(current)].sort()) {
      const found = search(next, [...trail, next]);
      if (found) {
        return found;
      }
    }
    return null;
  };
  const path = search(dependsOnId, [workPackageId, dependsOnId]);
  return path;
}

/** A loop of work packages as people read it: WP-001 → WP-002 → WP-001. */
export function describeLoop(loop: string[]): string {
  return loop.join(" → ");
}

/** A work package's status, worked out from its deliverables rather than recorded. */
export type WorkPackageStatus = "not_started" | "in_progress" | "done";

/**
 * Not started while every deliverable is, or when there are none; done when
 * every deliverable is; in progress otherwise.
 */
export function workPackageStatus(deliverables: Array<{ status: DeliverableStatus }>): WorkPackageStatus {
  if (deliverables.every((deliverable) => deliverable.status === "not_started")) {
    return "not_started";
  }
  return deliverables.every((deliverable) => deliverable.status === "done") ? "done" : "in_progress";
}

/**
 * Why a work package or deliverable event cannot be applied to a state, or null
 * when it can. These are the rules that hold across entities, so a branch event
 * can break them even when every entity it expected is unchanged: a criterion
 * in two unfinished deliverables, or a loop of dependencies.
 */
export function planningRuleBroken(event: ProductEvent, state: ProductModelState): { entityType: EntityType; entityId: string; rule: string } | null {
  if (event.type === "DeliverableCriterionAdded") {
    const { acceptance_criterion_id: criterionId, deliverable_id: deliverableId } = event.payload;
    const holder = [...state.deliverables.values()].find((deliverable) =>
      deliverable.id !== deliverableId && deliverable.criteria.some((criterion) => criterion.acceptanceCriterionId === criterionId));
    if (holder) {
      return {
        entityType: "acceptance_criterion",
        entityId: criterionId,
        rule: `Acceptance criterion ${criterionId} is already in deliverable ${holder.id}, so it cannot also be added to deliverable ${deliverableId}: a criterion can be in only one unfinished deliverable.`,
      };
    }
  }
  if (event.type === "WorkPackageDependencyAdded") {
    const { work_package_id: workPackageId, depends_on_work_package_id: dependsOnId } = event.payload;
    const loop = dependencyLoop((id) => state.workPackages.get(id)?.dependsOn ?? [], workPackageId, dependsOnId);
    if (loop) {
      return {
        entityType: "work_package",
        entityId: workPackageId,
        rule: `Making ${workPackageId} depend on ${dependsOnId} would make a loop of dependencies: ${describeLoop(loop)}.`,
      };
    }
  }
  return null;
}
