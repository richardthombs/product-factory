// SPDX-License-Identifier: GPL-3.0-or-later
import type {
  BranchDeltaChangeView,
  BranchDeltaConflictView,
  BranchDeltaDeliverableView,
  BranchDeltaReconciliationView,
  DeliverableView,
  WorkPackageView,
  BranchDeltaEntityView,
  BranchDeltaView,
  BranchDeltaWorkPackageView,
  ProjectionViewModel,
} from "../contract/projectionViewModel.js";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StatusBadge } from "./Badges.js";
import { EntityDetails, type DetailsFilter } from "./EntityDetails.js";
import { NodeStatus } from "./NodeStatus.js";
import { indexProjection, type ProjectionIndex } from "./projectionIndex.js";
import { TestStatusPills } from "./TestResults.js";
import { TextDifference } from "./TextDifference.js";
import { DELIVERABLE_KIND_LABELS, deliverableProgress, LockedMark, WorkPackageDetails } from "./WorkPackageDetails.js";

export type DeltaViewProps = {
  projection: ProjectionViewModel;
  /** The selected entity, work package or deliverable, if any. */
  selectedId?: string;
  onSelect: (id: string) => void;
  /** Opens an entity in the product model view. */
  onOpenEntity?: (id: string) => void;
  /** Opens a work package in the work packages view. */
  onOpenWorkPackage?: (id: string) => void;
};

export const DELTA_CHANGE_LABELS: Record<BranchDeltaChangeView, string> = {
  added: "Added",
  changed: "Changed",
  moved: "Moved",
  deprecated: "Deprecated",
  status_changed: "Status changed",
  delivered: "Delivered",
};

/** The words for the parts of a work package or deliverable a branch can change. */
const PART_WORDS: Record<string, string> = {
  name: "name",
  brief: "brief",
  size: "size",
  dependencies: "dependencies",
  context: "context",
  description: "description",
  done_when: "done-when",
};

/** "brief, size and dependencies". */
function listInWords(words: string[]): string {
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The first seven characters of a commit, as Git shows it. */
function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

/** Every entity in the delta that the branch itself changed, rather than one shown only as a parent. */
export function changedEntityCount(delta: BranchDeltaView | undefined): number {
  if (delta?.status !== "ok") {
    return 0;
  }
  const count = (entities: BranchDeltaEntityView[]): number =>
    entities.reduce((total, entity) => total + (entity.changes.length > 0 ? 1 : 0) + count(entity.children), 0);
  const workPackages = (delta.workPackages ?? []).reduce(
    (total, workPackage) => total + (workPackage.changes.length > 0 ? 1 : 0) + workPackage.deliverables.length,
    0,
  );
  return count(delta.entities) + workPackages;
}

/**
 * The branch delta view: what the current branch changed since it left its
 * base branch, as a collapsible tree of the changed entities under their
 * parents and the changed work packages with their deliverables, beside the
 * details of the one selected. Like the other views, it reads only the projection.
 */
export function DeltaView({ projection, selectedId, onSelect, onOpenEntity, onOpenWorkPackage }: DeltaViewProps) {
  const index = useMemo(() => indexProjection(projection), [projection]);
  // Only the user's own choices, and the ancestors revealed for a selection, are stored; everything else follows the defaults.
  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const isExpanded = (id: string, kind: TreeKind) => expandedOverrides.get(id) ?? expandedByDefault(kind);
  const toggle = (id: string, kind: TreeKind) => setExpandedOverrides((current) => new Map(current).set(id, !isExpanded(id, kind)));

  const delta = projection.branchDelta;
  // Expand the ancestors of the selected item, so it can be seen in the tree.
  const revealIds = delta?.status === "ok" && selectedId ? ancestorsInDelta(delta, selectedId) : [];
  const revealKey = revealIds.join("|");
  useEffect(() => {
    if (revealIds.length === 0) return;
    setExpandedOverrides((current) => {
      if (revealIds.every((id) => current.get(id) === true)) return current;
      const next = new Map(current);
      revealIds.forEach((id) => next.set(id, true));
      return next;
    });
    // revealKey captures the contents of revealIds.
  }, [revealKey]);

  if (!delta) {
    return <p className="pf-message pf-delta__message">The branch delta was not worked out for this page.</p>;
  }
  if (delta.status === "no_base") {
    return (
      <p className="pf-message pf-message--error pf-delta__message" data-delta-status="no_base">
        There is no branch to compare with: neither {delta.lookedFor.map((branch, position) => (
          <span key={branch}>
            {position > 0 ? " nor " : null}
            <code>{branch}</code>
          </span>
        ))}{" "}
        was found.
      </p>
    );
  }
  if (delta.status === "unavailable") {
    return (
      <p className="pf-message pf-message--error pf-delta__message" data-delta-status="unavailable">
        The branch delta could not be worked out: {delta.message}
      </p>
    );
  }

  const workPackages = delta.workPackages ?? [];
  const conflicts = conflictsByEntity(delta.reconciliation);
  const planning = planningOf(projection);
  const changedCriteria = changedCriterionIds(delta.entities);
  const unplanned = changedCriteria.filter((id) => !planning(id));
  const tree: TreeContext = { projection, index, selectedId, onSelect, isExpanded, toggle, conflicts, planning };
  return (
    <div className="pf-review__body pf-delta">
      <nav className="pf-review__tree" aria-label="Branch delta">
        <p className="pf-delta__summary">
          Changes since this branch left <code className="pf-delta__base">{delta.baseBranch}</code> at{" "}
          <code className="pf-delta__merge-base" title={delta.mergeBase}>
            {shortCommit(delta.mergeBase)}
          </code>
          , the merge-base.
        </p>
        {delta.reconciliation ? <ReconciliationSummary reconciliation={delta.reconciliation} baseBranch={delta.baseBranch} onSelect={onSelect} /> : null}
        {changedCriteria.length > 0 ? (
          <p className={`pf-delta__planning${unplanned.length > 0 ? " pf-delta__planning--unplanned" : ""}`} data-unplanned={unplanned.length}>
            {unplanned.length === 0
              ? `All ${changedCriteria.length === 1 ? "the changed acceptance criterion is" : `${changedCriteria.length} changed acceptance criteria are`} planned or delivered.`
              : `${unplanned.length} of ${changedCriteria.length} changed acceptance ${changedCriteria.length === 1 ? "criterion is" : "criteria are"} not planned in any unfinished deliverable, nor delivered as they are now.`}
          </p>
        ) : null}
        {delta.entities.length === 0 && workPackages.length === 0 ? (
          <p className="pf-message pf-delta__empty" data-delta-status="empty">
            There are no changes since this branch left {delta.baseBranch}.
          </p>
        ) : (
          <>
            <h3 className="pf-delta__heading">Product</h3>
            {delta.entities.length === 0 ? (
              <p className="pf-message pf-delta__empty" data-delta-status="product_unchanged">
                The product itself has not changed since this branch left {delta.baseBranch}.
              </p>
            ) : (
              <ul className="pf-tree__root pf-delta__entities">
                {delta.entities.map((entity) => (
                  <DeltaEntity key={entity.id} entity={entity} tree={tree} />
                ))}
              </ul>
            )}
            {workPackages.length > 0 ? (
              <section className="pf-delta__work-packages" aria-label="Work package changes">
                <h3 className="pf-delta__heading">Work packages</h3>
                <ul className="pf-tree__root pf-delta__entities">
                  {workPackages.map((workPackage) => (
                    <DeltaWorkPackage key={workPackage.id} workPackage={workPackage} tree={tree} />
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </nav>
      <section className="pf-review__details pf-delta__details" aria-label="Change details">
        <SelectedDetails
          projection={projection}
          index={index}
          filter={changesOnly(delta, conflicts, planning, onSelect)}
          selectedId={selectedId}
          onSelect={onSelect}
          onOpenEntity={onOpenEntity}
          onOpenWorkPackage={onOpenWorkPackage}
        />
      </section>
    </div>
  );
}

type TreeContext = {
  projection: ProjectionViewModel;
  index: ProjectionIndex;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  isExpanded: (id: string, kind: TreeKind) => boolean;
  toggle: (id: string, kind: TreeKind) => void;
  conflicts: ReadonlyMap<string, BranchDeltaConflictView[]>;
  planning: Planning;
};

/**
 * Where an acceptance criterion's work is: planned in an unfinished deliverable, or else delivered, at its
 * current text, in a delivered work package; null when neither, so it still needs planning.
 */
type Planning = (criterionId: string) => { kind: "planned" | "delivered"; deliverable: DeliverableView; workPackage: WorkPackageView } | null;

/**
 * Finds where criteria are planned: in a deliverable that is not deprecated, of a work package not yet
 * delivered. A criterion in no such deliverable counts as delivered when a delivered work package holds
 * it and it has not changed since, as being out of date shows.
 */
function planningOf(projection: ProjectionViewModel): Planning {
  const plannedIn = new Map<string, { kind: "planned"; deliverable: DeliverableView; workPackage: WorkPackageView }>();
  const deliveredIn = new Map<string, { kind: "delivered"; deliverable: DeliverableView; workPackage: WorkPackageView }>();
  for (const workPackage of projection.workPackages ?? []) {
    for (const deliverable of workPackage.deliverables) {
      if (deliverable.deprecatedReason !== null) continue;
      for (const criterion of deliverable.criteria) {
        if (workPackage.status !== "delivered") {
          plannedIn.set(criterion.acceptanceCriterionId, { kind: "planned", deliverable, workPackage });
        } else if (!criterion.outOfDate) {
          deliveredIn.set(criterion.acceptanceCriterionId, { kind: "delivered", deliverable, workPackage });
        }
      }
    }
  }
  return (criterionId) => plannedIn.get(criterionId) ?? deliveredIn.get(criterionId) ?? null;
}

/** The acceptance criteria the branch changed in any way, in the tree's order. */
function changedCriterionIds(entities: BranchDeltaEntityView[]): string[] {
  return entities.flatMap((entity) => [
    ...(entity.kind === "acceptance_criterion" && entity.changes.length > 0 ? [entity.id] : []),
    ...changedCriterionIds(entity.children),
  ]);
}

/** The conflicts found, by the entity each is on. */
function conflictsByEntity(reconciliation: BranchDeltaReconciliationView | undefined): Map<string, BranchDeltaConflictView[]> {
  const byEntity = new Map<string, BranchDeltaConflictView[]>();
  if (reconciliation?.status === "conflicts") {
    for (const conflict of reconciliation.conflicts) byEntity.set(conflict.entityId, [...(byEntity.get(conflict.entityId) ?? []), conflict]);
  }
  return byEntity;
}

/** Says whether the branch reconciles with the base branch's latest commit, listing any conflicts. */
function ReconciliationSummary({ reconciliation, baseBranch, onSelect }: { reconciliation: BranchDeltaReconciliationView; baseBranch: string; onSelect: (id: string) => void }) {
  if (reconciliation.status === "unavailable") {
    return (
      <p className="pf-delta__reconciliation pf-delta__reconciliation--unavailable" data-reconciliation="unavailable">
        Whether it reconciles with {baseBranch} could not be checked: {reconciliation.message}
      </p>
    );
  }
  const at = (
    <>
      <code>{baseBranch}</code> at <code title={reconciliation.baseCommit}>{shortCommit(reconciliation.baseCommit)}</code>
    </>
  );
  if (reconciliation.status === "clean") {
    return (
      <p className="pf-delta__reconciliation pf-delta__reconciliation--clean" data-reconciliation="clean">
        Reconciles cleanly with {at}.
      </p>
    );
  }
  return (
    <div className="pf-delta__reconciliation pf-delta__reconciliation--conflicts" data-reconciliation="conflicts">
      <p>
        Does not reconcile with {at}: {reconciliation.conflicts.length === 1 ? "1 conflict" : `${reconciliation.conflicts.length} conflicts`}.
      </p>
      <ul>
        {reconciliation.conflicts.map((conflict) => (
          <li key={`${conflict.eventId} ${conflict.entityId}`}>
            <button type="button" className="pf-link" onClick={() => onSelect(conflict.entityId)}>
              {conflict.entityId}
            </button>{" "}
            <ConflictWords conflict={conflict} baseBranch={baseBranch} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One conflict in words: what the branch event expected and what the base branch has, or the rule it breaks. */
function ConflictWords({ conflict, baseBranch }: { conflict: BranchDeltaConflictView; baseBranch: string }) {
  if (conflict.rule !== null) {
    return (
      <span className="pf-delta__conflict-words">
        <code>{conflict.eventId}</code> ({conflict.eventType}) would break a rule on {baseBranch}: {conflict.rule}
      </span>
    );
  }
  return (
    <span className="pf-delta__conflict-words">
      <code>{conflict.eventId}</code> ({conflict.eventType}) expected revision {conflict.expectedRevision}, but {baseBranch} has revision {conflict.actualRevision}
      {conflict.baseEvents.length > 0 ? (
        <>
          , changed by{" "}
          {conflict.baseEvents.map((event, position) => (
            <span key={event.id}>
              {position > 0 ? ", " : null}
              <code>{event.id}</code> ({event.type})
            </span>
          ))}
        </>
      ) : null}
      .
    </span>
  );
}

/** Flags on a row beside its change labels: a conflict on it, and for a changed criterion, that it is not planned. */
function RowFlags({ id, kind, changed, tree }: { id: string; kind: TreeKind; changed: boolean; tree: TreeContext }) {
  const conflict = tree.conflicts.has(id);
  const unplanned = kind === "acceptance_criterion" && changed && !tree.planning(id);
  if (!conflict && !unplanned) return null;
  return (
    <span className="pf-delta__flags">
      {conflict ? <span className="pf-badge pf-badge--conflict" data-conflict="true">Conflict</span> : null}
      {unplanned ? <span className="pf-badge pf-badge--unplanned" data-unplanned="true">Not planned</span> : null}
    </span>
  );
}

/** What a row of the delta tree holds. */
type TreeKind = BranchDeltaEntityView["kind"] | "work_package" | "deliverable";

/**
 * As in the product model tree, capabilities start expanded and features collapsed; requirements and below are
 * expanded once reached. Work packages start collapsed, so the work package list stays short until one is opened.
 */
function expandedByDefault(kind: TreeKind): boolean {
  return kind !== "feature" && kind !== "work_package";
}

/** The ids of the rows above an item in the delta tree, outermost first, or none when it is not in the tree. */
function ancestorsInDelta(delta: Extract<BranchDeltaView, { status: "ok" }>, id: string): string[] {
  const search = (entities: BranchDeltaEntityView[], above: string[]): string[] | null => {
    for (const entity of entities) {
      if (entity.id === id) return above;
      const found = search(entity.children, [...above, entity.id]);
      if (found) return found;
    }
    return null;
  };
  const inProduct = search(delta.entities, []);
  if (inProduct) return inProduct;
  const workPackage = (delta.workPackages ?? []).find((candidate) => candidate.deliverables.some((deliverable) => deliverable.id === id));
  return workPackage ? [workPackage.id] : [];
}

/** One row of the tree, as the product model tree draws it: the toggle, then the id and title, then labels and status. */
function TreeRow({ id, kind, title, hasChildren, tree, after }: { id: string; kind: TreeKind; title: string; hasChildren: boolean; tree: TreeContext; after: ReactNode }) {
  const expanded = tree.isExpanded(id, kind);
  return (
    <div className="pf-tree__row pf-delta__row">
      {hasChildren ? (
        <button
          type="button"
          className="pf-tree__toggle"
          aria-expanded={expanded}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${id}`}
          onClick={() => tree.toggle(id, kind)}
        >
          {expanded ? "▾" : "▸"}
        </button>
      ) : (
        <span className="pf-tree__toggle pf-tree__toggle--leaf" aria-hidden="true" />
      )}
      <button
        type="button"
        className="pf-tree__label"
        aria-current={id === tree.selectedId ? "true" : undefined}
        onClick={() => tree.onSelect(id)}
      >
        <span className="pf-tree__id">{id}</span>
        <span className="pf-tree__summary pf-delta__title">{title}</span>
      </button>
      {after}
    </div>
  );
}

function DeltaEntity({ entity, tree }: { entity: BranchDeltaEntityView; tree: TreeContext }) {
  const context = entity.changes.length === 0;
  const current = tree.index.entries.get(entity.id)?.entity;
  const expanded = tree.isExpanded(entity.id, entity.kind);
  return (
    <li
      className={`pf-tree__item pf-tree__item--${entity.kind} pf-delta__entity pf-delta__entity--${entity.kind}${context ? " pf-delta__entity--context" : ""}`}
      data-entity-id={entity.id}
      data-changes={entity.changes.join(" ")}
    >
      <TreeRow
        id={entity.id}
        kind={entity.kind}
        title={entity.title}
        hasChildren={entity.children.length > 0}
        tree={tree}
        after={
          <>
            <ChangeBadges changes={entity.changes} />
            <RowFlags id={entity.id} kind={entity.kind} changed={entity.changes.length > 0} tree={tree} />
            {current ? <NodeStatus entity={current} projection={tree.projection} /> : null}
          </>
        }
      />
      {entity.children.length > 0 && expanded ? (
        <ul className="pf-tree__children pf-delta__children">
          {entity.children.map((child) => (
            <DeltaEntity key={child.id} entity={child} tree={tree} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The labels for how something changed. */
function ChangeBadges({ changes }: { changes: BranchDeltaChangeView[] }) {
  return (
    <span className="pf-delta__changes">
      {changes.map((change) => (
        <span key={change} className={`pf-badge pf-badge--delta pf-badge--delta-${change}`}>
          {DELTA_CHANGE_LABELS[change]}
        </span>
      ))}
    </span>
  );
}

function DeltaWorkPackage({ workPackage, tree }: { workPackage: BranchDeltaWorkPackageView; tree: TreeContext }) {
  const context = workPackage.changes.length === 0;
  const current = tree.projection.workPackages?.find((candidate) => candidate.id === workPackage.id);
  const expanded = tree.isExpanded(workPackage.id, "work_package");
  return (
    <li
      className={`pf-tree__item pf-tree__item--work_package pf-delta__entity pf-delta__entity--work_package${context ? " pf-delta__entity--context" : ""}`}
      data-work-package-id={workPackage.id}
      data-changes={workPackage.changes.join(" ")}
    >
      <TreeRow
        id={workPackage.id}
        kind="work_package"
        title={workPackage.name}
        hasChildren={workPackage.deliverables.length > 0}
        tree={tree}
        after={
          <>
            <ChangeBadges changes={workPackage.changes} />
            <RowFlags id={workPackage.id} kind="work_package" changed={false} tree={tree} />
            {current ? (
              <span className="pf-node-status">
                {/* Delivered on this branch: the Delivered label already says what its status would. */}
                {workPackage.changes.includes("delivered") ? null : <StatusBadge status={current.status} />}
                {current.status === "delivered" ? <LockedMark /> : null}
                <span className="pf-work-packages__progress">{deliverableProgress(current)}</span>
                <TestStatusPills testStatus={current.testStatus} kind="feature" />
              </span>
            ) : null}
          </>
        }
      />
      {workPackage.changedParts.length > 0 ? (
        <p className="pf-delta__detail">Changed its {listInWords(workPackage.changedParts.map((part) => PART_WORDS[part] ?? part))}.</p>
      ) : null}
      {workPackage.deliverables.length > 0 && expanded ? (
        <ul className="pf-tree__children pf-delta__children">
          {workPackage.deliverables.map((deliverable) => (
            <DeltaDeliverable key={deliverable.id} deliverable={deliverable} tree={tree} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function DeltaDeliverable({ deliverable, tree }: { deliverable: BranchDeltaDeliverableView; tree: TreeContext }) {
  const current = tree.projection.workPackages?.flatMap((workPackage) => workPackage.deliverables).find((candidate) => candidate.id === deliverable.id);
  const details = [
    ...(deliverable.changedParts.length > 0 ? [`Changed its ${listInWords(deliverable.changedParts.map((part) => PART_WORDS[part] ?? part))}.`] : []),
    ...(deliverable.criteriaAdded.length > 0 ? [`Criteria added: ${deliverable.criteriaAdded.join(", ")}.`] : []),
    ...(deliverable.criteriaRemoved.length > 0 ? [`Criteria removed: ${deliverable.criteriaRemoved.join(", ")}.`] : []),
    ...(deliverable.criteriaUpdated.length > 0 ? [`Criteria brought up to date: ${deliverable.criteriaUpdated.join(", ")}.`] : []),
    ...(deliverable.movedFrom ? [`Moved here from ${deliverable.movedFrom}.`] : []),
  ];
  return (
    <li className="pf-tree__item pf-tree__item--deliverable pf-delta__entity pf-delta__entity--deliverable" data-deliverable-id={deliverable.id} data-changes={deliverable.changes.join(" ")}>
      <TreeRow
        id={deliverable.id}
        kind="deliverable"
        title={deliverable.name}
        hasChildren={false}
        tree={tree}
        after={
          <>
            <ChangeBadges changes={deliverable.changes} />
            <RowFlags id={deliverable.id} kind="deliverable" changed={false} tree={tree} />
            <span className="pf-node-status">
              <span className="pf-badge pf-badge--deliverable-kind">{DELIVERABLE_KIND_LABELS[deliverable.deliverableKind] ?? deliverable.deliverableKind}</span>
              {current ? <StatusBadge status={current.deprecatedReason !== null ? "deprecated" : current.status} /> : null}
            </span>
          </>
        }
      />
      {details.map((detail) => (
        <p key={detail} className="pf-delta__detail">
          {detail}
        </p>
      ))}
    </li>
  );
}

/**
 * What the details panel shows beneath the selected item: only what the branch
 * added or modified, and the parents on the way to it, each with its change labels.
 */
function changesOnly(
  delta: Extract<BranchDeltaView, { status: "ok" }>,
  conflicts: ReadonlyMap<string, BranchDeltaConflictView[]>,
  planning: Planning,
  onSelect: (id: string) => void,
): DetailsFilter {
  const changes = new Map<string, BranchDeltaChangeView[]>();
  const entities = new Map<string, BranchDeltaEntityView>();
  const visit = (entity: BranchDeltaEntityView) => {
    changes.set(entity.id, entity.changes);
    entities.set(entity.id, entity);
    entity.children.forEach(visit);
  };
  delta.entities.forEach(visit);
  for (const workPackage of delta.workPackages ?? []) {
    // In the details, a work package's status, Delivered, is shown just below its name, so the label would repeat it.
    changes.set(workPackage.id, workPackage.changes.filter((change) => change !== "delivered"));
    for (const deliverable of workPackage.deliverables) changes.set(deliverable.id, deliverable.changes);
  }
  return {
    shows: (id) => changes.has(id),
    mark: (id) => {
      const labels = changes.get(id);
      return labels && labels.length > 0 ? <ChangeBadges changes={labels} /> : null;
    },
    note: (id) => {
      const entity = entities.get(id);
      if (!entity) return null;
      const planned = entity.kind === "acceptance_criterion" && entity.changes.length > 0 ? planning(entity.id) : undefined;
      return (
        <>
          {(conflicts.get(id) ?? []).map((conflict) => (
            <p key={conflict.eventId} className="pf-delta__conflict" data-conflict-on={id}>
              <strong>Conflict with {delta.baseBranch}:</strong> <ConflictWords conflict={conflict} baseBranch={delta.baseBranch} />
            </p>
          ))}
          <BeforeAndAfter entity={entity} />
          {planned === undefined ? null : planned ? (
            <p className="pf-delta__planned" data-planned-in={planned.deliverable.id} data-planning={planned.kind}>
              {planned.kind === "delivered" ? "Delivered in" : "Planned in"}{" "}
              <button type="button" className="pf-link" onClick={() => onSelect(planned.deliverable.id)}>
                {planned.deliverable.id}
              </button>{" "}
              {planned.deliverable.name}, of{" "}
              <button type="button" className="pf-link" onClick={() => onSelect(planned.workPackage.id)}>
                {planned.workPackage.id}
              </button>{" "}
              {planned.workPackage.name}.
            </p>
          ) : (
            <p className="pf-delta__planned pf-delta__planned--none" data-planned-in="">
              Not planned in any unfinished deliverable, nor delivered as it is now.
            </p>
          )}
        </>
      );
    },
  };
}

/** What a changed entity's text is called. */
const TEXT_WORDS: Record<BranchDeltaEntityView["kind"], string> = {
  product: "Description",
  capability: "Description",
  feature: "Description",
  requirement: "Description",
  acceptance_criterion: "Text",
  test: "Description",
};

/**
 * What the branch did to an entity, beyond adding it: its name and text at the
 * merge-base and on the branch with the differences marked, the parent it moved
 * from and to, and why it was deprecated. Nothing for an entity the branch added,
 * whose text is already shown as it is on the branch.
 */
function BeforeAndAfter({ entity }: { entity: BranchDeltaEntityView }) {
  const { before, after } = entity;
  const items: ReactNode[] = [];
  if (before) {
    if (before.name !== null && after.name !== null && before.name !== after.name) {
      items.push(<Comparison key="name" label="Name" before={before.name} after={after.name} />);
    }
    if (before.text !== after.text) {
      items.push(<Comparison key="text" label={TEXT_WORDS[entity.kind]} before={before.text} after={after.text} />);
    }
    if (before.parent && after.parent && before.parent.id !== after.parent.id) {
      items.push(
        <div key="parent" className="pf-delta__move">
          <p>
            <span className="pf-delta__when">At the merge-base, under</span> <code>{before.parent.id}</code> {before.parent.title}
          </p>
          <p>
            <span className="pf-delta__when">On this branch, under</span> <code>{after.parent.id}</code> {after.parent.title}
          </p>
        </div>,
      );
    }
  }
  if (entity.deprecatedReason) {
    items.push(
      <p key="deprecated" className="pf-delta__deprecated">
        <strong>Deprecated on this branch:</strong> {entity.deprecatedReason}
      </p>,
    );
  }
  return items.length > 0 ? (
    <div className="pf-delta__before-after" data-before-after={entity.id}>
      {items}
    </div>
  ) : null;
}

/** A name or text at the merge-base, then on the branch with the words removed and added since marked. */
function Comparison({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="pf-delta__comparison" data-compared={label.toLowerCase()}>
      <p className="pf-delta__before">
        <span className="pf-delta__when">{label} at the merge-base:</span> {before}
      </p>
      <p className="pf-delta__after">
        <span className="pf-delta__when">{label} on this branch:</span> <TextDifference before={before} after={after} />
      </p>
    </div>
  );
}

/**
 * The details of the selected item, drawn as the other views draw them: an
 * entity as in the product model view, a work package as in the work packages
 * view, and a deliverable as its work package, brought into view at it.
 */
function SelectedDetails({
  projection,
  index,
  filter,
  selectedId,
  onSelect,
  onOpenEntity,
  onOpenWorkPackage,
}: {
  projection: ProjectionViewModel;
  index: ProjectionIndex;
  filter: DetailsFilter;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  onOpenEntity?: (id: string) => void;
  onOpenWorkPackage?: (id: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const workPackages = projection.workPackages ?? [];
  const entry = selectedId ? index.entries.get(selectedId) : undefined;
  const workPackage = selectedId
    ? workPackages.find((candidate) => candidate.id === selectedId || candidate.deliverables.some((deliverable) => deliverable.id === selectedId))
    : undefined;
  const deliverableId = workPackage && workPackage.id !== selectedId ? selectedId : undefined;

  // Outline the selected deliverable, and show the start of what is selected: the top of the panel, or the deliverable.
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    for (const marked of element.querySelectorAll("[data-delta-selected]")) marked.removeAttribute("data-delta-selected");
    const target = deliverableId ? element.querySelector<HTMLElement>(`[data-deliverable-id="${deliverableId}"]`) : null;
    target?.setAttribute("data-delta-selected", "true");
    const scroller = element.closest<HTMLElement>(".pf-review__details");
    if (!scroller) return;
    scroller.scrollTop = 0;
    if (target) {
      // A little room above, so its outline shows.
      scroller.scrollTop = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
    }
    // Only a new selection moves the panel; a live update to the same one leaves it where the reader put it.
  }, [selectedId]);

  if (entry) {
    return (
      <div ref={panel}>
        {onOpenEntity ? (
          <p className="pf-delta__open">
            <button type="button" className="pf-link" onClick={() => onOpenEntity(entry.entity.id)}>
              Open {entry.entity.id} in the product model view
            </button>
          </p>
        ) : null}
        <EntityDetails projection={projection} entry={entry} onSelect={onSelect} onOpenWorkPackage={onSelect} filter={filter} />
      </div>
    );
  }
  if (workPackage) {
    return (
      <div ref={panel}>
        {onOpenWorkPackage ? (
          <p className="pf-delta__open">
            <button type="button" className="pf-link" onClick={() => onOpenWorkPackage(workPackage.id)}>
              Open {workPackage.id} in the work packages view
            </button>
          </p>
        ) : null}
        <WorkPackageDetails
          workPackage={workPackage}
          workPackages={workPackages}
          onSelect={onSelect}
          onOpenCriterion={onSelect}
          filter={filter}
          currentCriterion={(id) => {
            const entity = index.entries.get(id)?.entity;
            return entity?.kind === "acceptance_criterion" ? { text: entity.text, deprecatedReason: entity.deprecatedReason, testStatus: entity.testStatus } : undefined;
          }}
        />
      </div>
    );
  }
  return (
    <div ref={panel}>
      <p className="pf-message">Choose a change to see its details.</p>
    </div>
  );
}