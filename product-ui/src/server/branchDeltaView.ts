// SPDX-License-Identifier: GPL-3.0-or-later
import type { BranchDeltaChangedEntities } from "../../../product-tools/src/delta/types.js";
import type { MergeBaseDelta, MergeBaseReconciliation } from "../../../product-tools/src/delta/mergeBaseDelta.js";
import { isRuleConflict } from "../../../product-tools/src/reconciliation/types.js";
import type { ProductModelState } from "../../../product-tools/src/projection/types.js";
import type { DeliverableChange, WorkPackageChange } from "../../../product-tools/src/delta/workPackageDelta.js";
import type {
  BranchDeltaChangeView,
  BranchDeltaDeliverableView,
  BranchDeltaEntityView,
  BranchDeltaReconciliationView,
  BranchDeltaVersionView,
  BranchDeltaView,
  BranchDeltaWorkPackageView,
} from "../contract/projectionViewModel.js";

/** Turns the merge-base delta into what the delta page shows: each changed entity under its parents, labelled with how it changed. */
export function buildBranchDeltaView(delta: MergeBaseDelta, state: ProductModelState): BranchDeltaView {
  if (delta.status !== "ok") {
    return delta;
  }
  const changes = changesById(delta.changedEntities);
  const deprecations = deprecationReasons(delta.changedEntities);
  const { baseState } = delta;
  const node = (kind: BranchDeltaEntityView["kind"], id: string, title: string, children: BranchDeltaEntityView[] = []): BranchDeltaEntityView => {
    const found = changes.get(id);
    const added = found?.kinds.has("added") ?? false;
    return {
      kind,
      id,
      title,
      changes: found ? CHANGE_ORDER.filter((change) => found.kinds.has(change)) : [],
      status: found?.status ?? null,
      before: added || !baseState ? null : version(baseState, kind, id),
      after: version(state, kind, id) ?? { name: null, text: title, parent: null },
      deprecatedReason: deprecations.get(id) ?? null,
      children,
    };
  };

  const { contextualChanges } = delta;
  const entities: BranchDeltaEntityView[] = [];
  if (contextualChanges.product) {
    entities.push(node("product", contextualChanges.product.product_id, contextualChanges.product.product_name));
  }
  for (const capability of contextualChanges.capabilities) {
    entities.push(
      node("capability", capability.capability_id, capability.capability_name, capability.features.map((feature) =>
        node("feature", feature.feature_id, feature.feature_name, feature.requirements.map((requirement) =>
          node("requirement", requirement.requirement_id, requirement.description, requirement.acceptance_criteria.map((criterion) =>
            node("acceptance_criterion", criterion.acceptance_criterion_id, criterion.text, criterion.tests.map((test) =>
              node("test", test.test_id, state.tests.get(test.test_id)?.description ?? test.test_id))))))))),
    );
  }

  return {
    status: "ok",
    baseBranch: delta.baseBranch,
    mergeBase: delta.mergeBase,
    eventCount: delta.branchOnlyEvents.length,
    entities,
    workPackages: delta.workPackageChanges.map((change) => workPackageView(change, state)),
    reconciliation: reconciliationView(delta.reconciliation),
  };
}

function reconciliationView(reconciliation: MergeBaseReconciliation): BranchDeltaReconciliationView {
  if (reconciliation.status === "unavailable") {
    return reconciliation;
  }
  const { result, baseCommit, baseEvents } = reconciliation;
  if (result.status === "clean") {
    return { status: "clean", baseCommit };
  }
  return {
    status: "conflicts",
    baseCommit,
    conflicts: result.conflicts.map((conflict) => ({
      eventId: conflict.event_id,
      eventType: conflict.event_type,
      entityType: conflict.entity_type,
      entityId: conflict.entity_id,
      expectedRevision: isRuleConflict(conflict) ? null : conflict.expected_revision,
      actualRevision: isRuleConflict(conflict) ? null : conflict.actual_revision,
      rule: isRuleConflict(conflict) ? conflict.rule : null,
      baseEvents: isRuleConflict(conflict)
        ? []
        : conflict.base_event_ids.map((id) => ({ id, type: baseEvents[id]?.type ?? "", occurredAt: baseEvents[id]?.occurredAt ?? "" })),
    })),
  };
}

function workPackageView(change: WorkPackageChange, state: ProductModelState): BranchDeltaWorkPackageView {
  return {
    id: change.work_package_id,
    name: state.workPackages.get(change.work_package_id)?.name ?? change.work_package_id,
    changes: [
      ...(change.added ? ["added" as const] : []),
      ...(change.changed_parts.length > 0 ? ["changed" as const] : []),
      ...(change.delivered ? ["delivered" as const] : []),
    ],
    changedParts: change.changed_parts,
    deliverables: change.deliverables.map((deliverable) => deliverableView(deliverable, state)),
  };
}

function deliverableView(change: DeliverableChange, state: ProductModelState): BranchDeltaDeliverableView {
  const current = state.deliverables.get(change.deliverable_id);
  const changed = change.changed_parts.length > 0 || change.criteria_added.length > 0 || change.criteria_removed.length > 0 || change.criteria_updated.length > 0;
  return {
    id: change.deliverable_id,
    name: current?.name ?? change.deliverable_id,
    deliverableKind: current?.kind ?? "criteria",
    changes: [
      ...(change.added ? ["added" as const] : []),
      ...(changed ? ["changed" as const] : []),
      ...(change.moved_from_work_package_id !== null ? ["moved" as const] : []),
      ...(change.deprecated ? ["deprecated" as const] : []),
      ...(change.status !== null ? ["status_changed" as const] : []),
    ],
    status: change.status,
    changedParts: change.changed_parts,
    criteriaAdded: change.criteria_added,
    criteriaRemoved: change.criteria_removed,
    criteriaUpdated: change.criteria_updated,
    movedFrom: change.moved_from_work_package_id,
  };
}

/** An entity as a state holds it: its name, description or text, and its parent; null when the state does not hold it. */
function version(state: ProductModelState, kind: BranchDeltaEntityView["kind"], id: string): BranchDeltaVersionView | null {
  switch (kind) {
    case "product":
      return state.product.id === id ? { name: state.product.name, text: state.product.description, parent: null } : null;
    case "capability": {
      const capability = state.capabilities.get(id);
      return capability ? { name: capability.name, text: capability.description, parent: null } : null;
    }
    case "feature": {
      const feature = state.features.get(id);
      if (!feature) return null;
      const parent = state.capabilities.get(feature.capabilityId);
      return { name: feature.name, text: feature.description, parent: { id: feature.capabilityId, title: parent?.name ?? feature.capabilityId } };
    }
    case "requirement": {
      const requirement = state.requirements.get(id);
      if (!requirement) return null;
      const parent = state.features.get(requirement.featureId);
      return { name: null, text: requirement.description, parent: { id: requirement.featureId, title: parent?.name ?? requirement.featureId } };
    }
    case "acceptance_criterion": {
      const criterion = state.acceptanceCriteria.get(id);
      if (!criterion) return null;
      const parent = state.requirements.get(criterion.requirementId);
      return { name: null, text: criterion.text, parent: { id: criterion.requirementId, title: parent?.description ?? criterion.requirementId } };
    }
    case "test": {
      const test = state.tests.get(id);
      if (!test) return null;
      const parent = state.acceptanceCriteria.get(test.acceptanceCriterionId);
      return { name: null, text: test.description ?? test.testName ?? id, parent: { id: test.acceptanceCriterionId, title: parent?.text ?? test.acceptanceCriterionId } };
    }
  }
}

/** Why the branch deprecated each entity it deprecated, by id. */
function deprecationReasons(changed: BranchDeltaChangedEntities): Map<string, string> {
  return new Map([
    ...changed.features.deprecated.map((item) => [item.feature_id, item.reason] as const),
    ...changed.requirements.deprecated.map((item) => [item.requirement_id, item.reason] as const),
    ...changed.acceptance_criteria.deprecated.map((item) => [item.acceptance_criterion_id, item.reason] as const),
    ...changed.tests.deprecated.map((item) => [item.test_id, item.reason] as const),
  ]);
}

const CHANGE_ORDER: BranchDeltaChangeView[] = ["added", "changed", "moved", "deprecated", "status_changed"];

/** How each entity changed, by id, and the last status it was given. */
function changesById(changed: BranchDeltaChangedEntities): Map<string, { kinds: Set<BranchDeltaChangeView>; status: string | null }> {
  const byId = new Map<string, { kinds: Set<BranchDeltaChangeView>; status: string | null }>();
  const mark = (id: string, kind: BranchDeltaChangeView, status: string | null = null) => {
    const entry = byId.get(id) ?? { kinds: new Set<BranchDeltaChangeView>(), status: null };
    entry.kinds.add(kind);
    if (status !== null) {
      entry.status = status;
    }
    byId.set(id, entry);
  };

  for (const item of changed.product.changed) mark(item.product_id, "changed");
  for (const item of changed.capabilities.added) mark(item.capability_id, "added");
  for (const item of changed.capabilities.changed) mark(item.capability_id, "changed");
  for (const item of changed.capabilities.status_changed) mark(item.capability_id, "status_changed", item.status);
  for (const item of changed.features.added) mark(item.feature_id, "added");
  for (const item of changed.features.changed) mark(item.feature_id, "changed");
  for (const item of changed.features.moved) mark(item.feature_id, "moved");
  for (const item of changed.features.deprecated) mark(item.feature_id, "deprecated");
  for (const item of changed.features.status_changed) mark(item.feature_id, "status_changed", item.status);
  for (const item of changed.requirements.added) mark(item.requirement_id, "added");
  for (const item of changed.requirements.changed) mark(item.requirement_id, "changed");
  for (const item of changed.requirements.moved) mark(item.requirement_id, "moved");
  for (const item of changed.requirements.deprecated) mark(item.requirement_id, "deprecated");
  for (const item of changed.acceptance_criteria.added) mark(item.acceptance_criterion_id, "added");
  for (const item of changed.acceptance_criteria.changed) mark(item.acceptance_criterion_id, "changed");
  for (const item of changed.acceptance_criteria.moved) mark(item.acceptance_criterion_id, "moved");
  for (const item of changed.acceptance_criteria.deprecated) mark(item.acceptance_criterion_id, "deprecated");
  for (const item of changed.tests.added) mark(item.test_id, "added");
  for (const item of changed.tests.changed) mark(item.test_id, "changed");
  for (const item of changed.tests.moved) mark(item.test_id, "moved");
  for (const item of changed.tests.deprecated) mark(item.test_id, "deprecated");
  return byId;
}
