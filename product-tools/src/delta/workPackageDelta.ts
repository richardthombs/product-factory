// SPDX-License-Identifier: GPL-3.0-or-later
import type { ProductModelState } from "../projection/types.js";
import type { LoadedEvent } from "../validation/types.js";

/** The parts of a work package a branch can change. */
export type WorkPackagePart = "name" | "brief" | "size" | "dependencies" | "context";

/** The parts of a deliverable a branch can change, besides its criteria. */
export type DeliverablePart = "name" | "description" | "done_when";

/** What a branch did to one deliverable. */
export type DeliverableChange = {
  deliverable_id: string;
  /** The work package it is in on the branch. */
  work_package_id: string;
  added: boolean;
  /** Which of its name, description and done-when the branch changed. Empty for an added deliverable. */
  changed_parts: DeliverablePart[];
  /** Criteria in it on the branch that were not in it at the start, in id order. Empty for an added deliverable. */
  criteria_added: string[];
  /** Criteria in it at the start that are not in it on the branch, in id order. */
  criteria_removed: string[];
  /** Criteria in it at both ends whose target the branch brought up to date, in id order. */
  criteria_updated: string[];
  /** The work package it was in at the start, when the branch moved it; null otherwise. */
  moved_from_work_package_id: string | null;
  deprecated: boolean;
  /** The status the branch last gave it, when it gave one to a deliverable that existed at the start; null otherwise. */
  status: string | null;
};

/** What a branch did to one work package, and to the deliverables in it. */
export type WorkPackageChange = {
  work_package_id: string;
  added: boolean;
  /** Which of its name, brief, size, dependencies and context the branch changed. Empty for an added work package. */
  changed_parts: WorkPackagePart[];
  delivered: boolean;
  /** Its deliverables the branch changed, in id order. Empty when only the work package itself changed. */
  deliverables: DeliverableChange[];
};

type WorkState = Pick<ProductModelState, "workPackages" | "deliverables">;

const WORK_PACKAGE_PARTS: WorkPackagePart[] = ["name", "brief", "size", "dependencies", "context"];
const DELIVERABLE_PARTS: DeliverablePart[] = ["name", "description", "done_when"];

/**
 * Works out what the branch's events did to work packages and deliverables:
 * which it added, changed, delivered, moved, deprecated or gave a new status.
 * Criteria are compared between the start and the branch, so a criterion
 * moved between deliverables counts as removed from one and added to the other.
 * A work package with no change of its own is included when a deliverable in it
 * changed. Work packages come in id order.
 */
export function workPackageChanges(branchOnlyEvents: LoadedEvent[], baseState: WorkState, currentState: WorkState): WorkPackageChange[] {
  type Marks = { added: boolean; parts: Set<string>; delivered: boolean };
  type DeliverableMarks = Marks & { criteriaTouched: Set<string>; moved: boolean; deprecated: boolean; status: string | null };
  const workPackages = new Map<string, Marks>();
  const deliverables = new Map<string, DeliverableMarks>();
  const workPackage = (id: string) => {
    const marks = workPackages.get(id) ?? { added: false, parts: new Set<string>(), delivered: false };
    workPackages.set(id, marks);
    return marks;
  };
  const deliverable = (id: string) => {
    const marks = deliverables.get(id) ?? { added: false, parts: new Set<string>(), delivered: false, criteriaTouched: new Set<string>(), moved: false, deprecated: false, status: null };
    deliverables.set(id, marks);
    return marks;
  };

  for (const { event } of branchOnlyEvents) {
    switch (event.type) {
      case "WorkPackageAdded":
        workPackage(event.payload.work_package_id).added = true;
        break;
      case "WorkPackageChanged":
        for (const part of ["name", "brief", "size"] as const) {
          if (event.payload[part] !== undefined) workPackage(event.payload.work_package_id).parts.add(part);
        }
        break;
      case "WorkPackageDependencyAdded":
      case "WorkPackageDependencyRemoved":
        workPackage(event.payload.work_package_id).parts.add("dependencies");
        break;
      case "WorkPackageContextAdded":
      case "WorkPackageContextRemoved":
        workPackage(event.payload.work_package_id).parts.add("context");
        break;
      case "WorkPackageDelivered":
        workPackage(event.payload.work_package_id).delivered = true;
        break;
      case "DeliverableAdded":
        deliverable(event.payload.deliverable_id).added = true;
        break;
      case "DeliverableChanged":
        if (event.payload.name !== undefined) deliverable(event.payload.deliverable_id).parts.add("name");
        if (event.payload.description !== undefined) deliverable(event.payload.deliverable_id).parts.add("description");
        if (event.payload.done_when !== undefined) deliverable(event.payload.deliverable_id).parts.add("done_when");
        break;
      case "DeliverableMovedToWorkPackage":
        deliverable(event.payload.deliverable_id).moved = true;
        break;
      case "DeliverableCriterionAdded":
      case "DeliverableCriterionRemoved":
      case "DeliverableCriterionUpdated":
        deliverable(event.payload.deliverable_id).criteriaTouched.add(event.payload.acceptance_criterion_id);
        break;
      case "DeliverableCriterionMoved":
        deliverable(event.payload.from_deliverable_id).criteriaTouched.add(event.payload.acceptance_criterion_id);
        deliverable(event.payload.to_deliverable_id).criteriaTouched.add(event.payload.acceptance_criterion_id);
        break;
      case "DeliverableStatusChanged":
        deliverable(event.payload.deliverable_id).status = event.payload.status;
        break;
      case "DeliverableDeprecated":
        deliverable(event.payload.deliverable_id).deprecated = true;
        break;
      default:
        break;
    }
  }

  const changedDeliverables = new Map<string, DeliverableChange[]>();
  for (const [id, marks] of deliverables) {
    const current = currentState.deliverables.get(id);
    if (!current) continue;
    const base = marks.added ? undefined : baseState.deliverables.get(id);
    const criteriaAt = (state: typeof current | undefined) => new Map((state?.criteria ?? []).map((criterion) => [criterion.acceptanceCriterionId, criterion]));
    const before = criteriaAt(base);
    const after = criteriaAt(current);
    const sorted = (ids: Iterable<string>) => [...ids].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const change: DeliverableChange = {
      deliverable_id: id,
      work_package_id: current.workPackageId,
      added: marks.added,
      changed_parts: marks.added ? [] : DELIVERABLE_PARTS.filter((part) => marks.parts.has(part)),
      criteria_added: marks.added ? [] : sorted([...after.keys()].filter((criterion) => !before.has(criterion))),
      criteria_removed: marks.added ? [] : sorted([...before.keys()].filter((criterion) => !after.has(criterion))),
      criteria_updated: marks.added
        ? []
        : sorted([...marks.criteriaTouched].filter((criterion) => before.has(criterion) && after.has(criterion) && before.get(criterion)!.target.revision !== after.get(criterion)!.target.revision)),
      moved_from_work_package_id: !marks.added && marks.moved && base && base.workPackageId !== current.workPackageId ? base.workPackageId : null,
      deprecated: marks.deprecated,
      status: marks.added ? null : marks.status,
    };
    const changed =
      change.added || change.changed_parts.length > 0 || change.criteria_added.length > 0 || change.criteria_removed.length > 0 ||
      change.criteria_updated.length > 0 || change.moved_from_work_package_id !== null || change.deprecated || change.status !== null;
    if (!changed) continue;
    const list = changedDeliverables.get(current.workPackageId) ?? [];
    list.push(change);
    changedDeliverables.set(current.workPackageId, list);
  }

  const ids = new Set([...workPackages.keys(), ...changedDeliverables.keys()]);
  const result: WorkPackageChange[] = [];
  for (const id of ids) {
    if (!currentState.workPackages.has(id)) continue;
    const marks = workPackages.get(id);
    const added = marks?.added ?? false;
    const change: WorkPackageChange = {
      work_package_id: id,
      added,
      changed_parts: added ? [] : WORK_PACKAGE_PARTS.filter((part) => marks?.parts.has(part)),
      delivered: marks?.delivered ?? false,
      deliverables: (changedDeliverables.get(id) ?? []).sort((a, b) => a.deliverable_id.localeCompare(b.deliverable_id, "en", { numeric: true })),
    };
    if (change.added || change.changed_parts.length > 0 || change.delivered || change.deliverables.length > 0) {
      result.push(change);
    }
  }
  return result.sort((a, b) => a.work_package_id.localeCompare(b.work_package_id, "en", { numeric: true }));
}
