// SPDX-License-Identifier: GPL-3.0-or-later
import type { DeliverableState, ProductModelState } from "../projection/types.js";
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

/** A work package's status, worked out from its deliverables, or delivered once that is recorded. */
export type WorkPackageStatus = "not_started" | "in_progress" | "done" | "delivered";

/**
 * Delivered once recorded; otherwise not started while every deliverable is,
 * or when there are none; done when every deliverable is; in progress otherwise.
 * Give it only the deliverables that are not deprecated.
 */
export function workPackageStatus(deliverables: Array<{ status: DeliverableStatus }>, delivered = false): WorkPackageStatus {
  if (delivered) {
    return "delivered";
  }
  if (deliverables.every((deliverable) => deliverable.status === "not_started")) {
    return "not_started";
  }
  return deliverables.every((deliverable) => deliverable.status === "done") ? "done" : "in_progress";
}

/**
 * Why a work package or deliverable event cannot be applied to a state, or null
 * when it can. These are the rules that hold across entities, so a branch event
 * can break them even when every entity it expected is unchanged: a criterion
 * in two unfinished deliverables, a loop of dependencies, a change to a
 * delivered work package, or delivering one whose deliverables are not all done.
 */
export function planningRuleBroken(event: ProductEvent, state: ProductModelState): { entityType: EntityType; entityId: string; rule: string } | null {
  const locked = deliveredWorkPackageChanged(event, state);
  if (locked) {
    return { entityType: "work_package", entityId: locked, rule: deliveredMessage(locked) };
  }
  const deprecated = deprecatedDeliverableChanged(event, state);
  if (deprecated) {
    return { entityType: "deliverable", entityId: deprecated.id, rule: deprecatedMessage(deprecated) };
  }
  if (event.type === "WorkPackageDelivered") {
    const notDone = deliverablesNotDone(state, event.payload.work_package_id);
    if (notDone.length > 0) {
      return {
        entityType: "work_package",
        entityId: event.payload.work_package_id,
        rule: `${event.payload.work_package_id} cannot be delivered, because ${notDone.map((deliverable) => deliverable.id).join(", ")} ${notDone.length === 1 ? "is" : "are"} not done.`,
      };
    }
  }
  if (event.type === "DeliverableCriterionAdded") {
    const { acceptance_criterion_id: criterionId, deliverable_id: deliverableId } = event.payload;
    const holder = unfinishedDeliverableContaining(state, criterionId);
    if (holder && holder.id !== deliverableId) {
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

/** Whether a work package is delivered, which locks it and its deliverables. */
export function isDelivered(state: ProductModelState, workPackageId: string): boolean {
  return state.workPackages.get(workPackageId)?.delivered !== undefined;
}

/** Whether a deliverable is unfinished: neither deprecated nor in a delivered work package. */
export function isUnfinished(state: ProductModelState, deliverable: DeliverableState): boolean {
  return deliverable.deprecatedReason === undefined && !isDelivered(state, deliverable.workPackageId);
}

/** A work package's deliverables that are not deprecated, which are the ones that count, in id order. */
export function liveDeliverables(state: ProductModelState, workPackageId: string): DeliverableState[] {
  return (state.workPackages.get(workPackageId)?.deliverableIds ?? [])
    .map((id) => state.deliverables.get(id))
    .filter((deliverable): deliverable is DeliverableState => deliverable !== undefined && deliverable.deprecatedReason === undefined);
}

/** The unfinished deliverable holding an acceptance criterion, if any. There is at most one. */
export function unfinishedDeliverableContaining(state: ProductModelState, acceptanceCriterionId: string): DeliverableState | undefined {
  return [...state.deliverables.values()].find((deliverable) =>
    isUnfinished(state, deliverable) && deliverable.criteria.some((criterion) => criterion.acceptanceCriterionId === acceptanceCriterionId));
}

/** The deliverables of a work package that are neither done nor deprecated, in id order. */
export function deliverablesNotDone(state: ProductModelState, workPackageId: string): DeliverableState[] {
  return liveDeliverables(state, workPackageId).filter((deliverable) => deliverable.status !== "done");
}

/** What a command says when it would change a deprecated deliverable. */
export function deprecatedMessage(deliverable: Pick<DeliverableState, "id" | "deprecatedReason">): string {
  return `${deliverable.id} is deprecated (${deliverable.deprecatedReason}), so it cannot be changed.`;
}

/** The deprecated deliverable an event would change, give a status or change the criteria of, if any. */
export function deprecatedDeliverableChanged(typeAndPayload: Pick<ProductEvent, "type" | "payload">, state: ProductModelState): DeliverableState | null {
  const event = typeAndPayload as ProductEvent;
  let ids: string[] = [];
  switch (event.type) {
    case "DeliverableChanged":
    case "DeliverableStatusChanged":
    case "DeliverableMovedToWorkPackage":
    case "DeliverableDeprecated":
    case "DeliverableCriterionAdded":
    case "DeliverableCriterionRemoved":
    case "DeliverableCriterionUpdated":
      ids = [event.payload.deliverable_id];
      break;
    case "DeliverableCriterionMoved":
      ids = [event.payload.from_deliverable_id, event.payload.to_deliverable_id];
      break;
    default:
      return null;
  }
  return ids.map((id) => state.deliverables.get(id)).find((deliverable): deliverable is DeliverableState => deliverable?.deprecatedReason !== undefined) ?? null;
}

/** What a command says when it would change a delivered work package. */
export function deliveredMessage(workPackageId: string): string {
  return `${workPackageId} is delivered, so it and its deliverables cannot be changed.`;
}

/**
 * The delivered work package an event would change, or null when it changes
 * none. A link from another work package to a delivered one does not change it.
 */
export function deliveredWorkPackageChanged(typeAndPayload: Pick<ProductEvent, "type" | "payload">, state: ProductModelState): string | null {
  // The type and payload of an event always match, so it can be read as a whole event.
  const event = typeAndPayload as ProductEvent;
  const ofDeliverable = (deliverableId: string) => state.deliverables.get(deliverableId)?.workPackageId;
  let workPackageIds: Array<string | undefined> = [];
  switch (event.type) {
    case "WorkPackageChanged":
    case "WorkPackageDependencyAdded":
    case "WorkPackageDependencyRemoved":
    case "WorkPackageContextAdded":
    case "WorkPackageContextRemoved":
    case "WorkPackageDelivered":
    case "DeliverableAdded":
      workPackageIds = [event.payload.work_package_id];
      break;
    case "DeliverableMovedToWorkPackage":
      workPackageIds = [ofDeliverable(event.payload.deliverable_id), event.payload.work_package_id];
      break;
    case "DeliverableChanged":
    case "DeliverableStatusChanged":
    case "DeliverableDeprecated":
    case "DeliverableCriterionAdded":
    case "DeliverableCriterionRemoved":
    case "DeliverableCriterionUpdated":
      workPackageIds = [ofDeliverable(event.payload.deliverable_id)];
      break;
    case "DeliverableCriterionMoved":
      workPackageIds = [ofDeliverable(event.payload.from_deliverable_id), ofDeliverable(event.payload.to_deliverable_id)];
      break;
    default:
      return null;
  }
  return workPackageIds.find((id): id is string => id !== undefined && isDelivered(state, id)) ?? null;
}
