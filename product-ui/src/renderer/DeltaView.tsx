// SPDX-License-Identifier: GPL-3.0-or-later
import type {
  BranchDeltaChangeView,
  BranchDeltaDeliverableView,
  BranchDeltaEntityView,
  BranchDeltaView,
  BranchDeltaWorkPackageView,
  ProjectionViewModel,
} from "../contract/projectionViewModel.js";
import { StatusBadge } from "./Badges.js";
import { ENTITY_KIND_LABELS } from "./projectionIndex.js";
import { DELIVERABLE_KIND_LABELS } from "./WorkPackageDetails.js";

export type DeltaViewProps = {
  projection: ProjectionViewModel;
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
 * The branch delta view: what the current branch changed in the product since
 * it left its base branch, each changed entity under its parents. Like the other
 * views, it reads only the projection.
 */
export function DeltaView({ projection, onOpenEntity, onOpenWorkPackage }: DeltaViewProps) {
  const delta = projection.branchDelta;
  if (!delta) {
    return <p className="pf-message pf-delta__message">The branch delta was not worked out for this page.</p>;
  }
  if (delta.status === "no_base") {
    return (
      <p className="pf-message pf-message--error pf-delta__message" data-delta-status="no_base">
        There is no branch to compare with: neither {delta.lookedFor.map((branch, index) => (
          <span key={branch}>
            {index > 0 ? " nor " : null}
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

  const base = (
    <>
      <code className="pf-delta__base">{delta.baseBranch}</code> at <code className="pf-delta__merge-base" title={delta.mergeBase}>{shortCommit(delta.mergeBase)}</code>
    </>
  );
  const workPackages = delta.workPackages ?? [];
  return (
    <section className="pf-delta" aria-label="Branch delta">
      <p className="pf-delta__summary">
        Changes since this branch left {base}, the merge-base.
      </p>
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
            <ul className="pf-delta__entities">
              {delta.entities.map((entity) => (
                <DeltaEntity key={entity.id} entity={entity} onOpenEntity={onOpenEntity} />
              ))}
            </ul>
          )}
          {workPackages.length > 0 ? (
            <section className="pf-delta__work-packages" aria-label="Work package changes">
              <h3 className="pf-delta__heading">Work packages</h3>
              <ul className="pf-delta__entities">
                {workPackages.map((workPackage) => (
                  <DeltaWorkPackage key={workPackage.id} workPackage={workPackage} onOpenWorkPackage={onOpenWorkPackage} />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </section>
  );
}

function DeltaEntity({ entity, onOpenEntity }: { entity: BranchDeltaEntityView; onOpenEntity?: (id: string) => void }) {
  const context = entity.changes.length === 0;
  return (
    <li
      className={`pf-delta__entity pf-delta__entity--${entity.kind}${context ? " pf-delta__entity--context" : ""}`}
      data-entity-id={entity.id}
      data-changes={entity.changes.join(" ")}
    >
      <div className="pf-delta__row">
        <span className="pf-visually-hidden">{ENTITY_KIND_LABELS[entity.kind]} </span>
        {onOpenEntity ? (
          <button type="button" className="pf-link pf-delta__id" onClick={() => onOpenEntity(entity.id)}>
            {entity.id}
          </button>
        ) : (
          <span className="pf-delta__id">{entity.id}</span>
        )}
        <ChangeBadges changes={entity.changes} status={entity.status} />
        <span className="pf-delta__title">{entity.title}</span>
      </div>
      {entity.children.length > 0 ? (
        <ul className="pf-delta__children">
          {entity.children.map((child) => (
            <DeltaEntity key={child.id} entity={child} onOpenEntity={onOpenEntity} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The labels for how something changed, then its new status, if it has one. */
function ChangeBadges({ changes, status }: { changes: BranchDeltaChangeView[]; status: string | null }) {
  return (
    <span className="pf-delta__changes">
      {changes.map((change) => (
        <span key={change} className={`pf-badge pf-badge--delta pf-badge--delta-${change}`}>
          {DELTA_CHANGE_LABELS[change]}
        </span>
      ))}
      {status ? <StatusBadge status={status} /> : null}
    </span>
  );
}

function WorkPackageLink({ id, onOpenWorkPackage }: { id: string; onOpenWorkPackage?: (id: string) => void }) {
  return onOpenWorkPackage ? (
    <button type="button" className="pf-link pf-delta__id" onClick={() => onOpenWorkPackage(id)}>
      {id}
    </button>
  ) : (
    <span className="pf-delta__id">{id}</span>
  );
}

function DeltaWorkPackage({ workPackage, onOpenWorkPackage }: { workPackage: BranchDeltaWorkPackageView; onOpenWorkPackage?: (id: string) => void }) {
  const context = workPackage.changes.length === 0;
  return (
    <li
      className={`pf-delta__entity pf-delta__entity--work_package${context ? " pf-delta__entity--context" : ""}`}
      data-work-package-id={workPackage.id}
      data-changes={workPackage.changes.join(" ")}
    >
      <div className="pf-delta__row">
        <span className="pf-visually-hidden">Work package </span>
        <WorkPackageLink id={workPackage.id} onOpenWorkPackage={onOpenWorkPackage} />
        <ChangeBadges changes={workPackage.changes} status={null} />
        <span className="pf-delta__title">{workPackage.name}</span>
      </div>
      {workPackage.changedParts.length > 0 ? (
        <p className="pf-delta__detail">Changed its {listInWords(workPackage.changedParts.map((part) => PART_WORDS[part] ?? part))}.</p>
      ) : null}
      {workPackage.deliverables.length > 0 ? (
        <ul className="pf-delta__children">
          {workPackage.deliverables.map((deliverable) => (
            <DeltaDeliverable key={deliverable.id} deliverable={deliverable} onOpenWorkPackage={onOpenWorkPackage} workPackageId={workPackage.id} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function DeltaDeliverable({
  deliverable,
  workPackageId,
  onOpenWorkPackage,
}: {
  deliverable: BranchDeltaDeliverableView;
  workPackageId: string;
  onOpenWorkPackage?: (id: string) => void;
}) {
  const details = [
    ...(deliverable.changedParts.length > 0 ? [`Changed its ${listInWords(deliverable.changedParts.map((part) => PART_WORDS[part] ?? part))}.`] : []),
    ...(deliverable.criteriaAdded.length > 0 ? [`Criteria added: ${deliverable.criteriaAdded.join(", ")}.`] : []),
    ...(deliverable.criteriaRemoved.length > 0 ? [`Criteria removed: ${deliverable.criteriaRemoved.join(", ")}.`] : []),
    ...(deliverable.criteriaUpdated.length > 0 ? [`Criteria brought up to date: ${deliverable.criteriaUpdated.join(", ")}.`] : []),
    ...(deliverable.movedFrom ? [`Moved here from ${deliverable.movedFrom}.`] : []),
  ];
  return (
    <li className="pf-delta__entity pf-delta__entity--deliverable" data-deliverable-id={deliverable.id} data-changes={deliverable.changes.join(" ")}>
      <div className="pf-delta__row">
        <span className="pf-visually-hidden">Deliverable </span>
        {onOpenWorkPackage ? (
          <button type="button" className="pf-link pf-delta__id" onClick={() => onOpenWorkPackage(workPackageId)}>
            {deliverable.id}
          </button>
        ) : (
          <span className="pf-delta__id">{deliverable.id}</span>
        )}
        <span className="pf-badge pf-badge--deliverable-kind">{DELIVERABLE_KIND_LABELS[deliverable.deliverableKind] ?? deliverable.deliverableKind}</span>
        <ChangeBadges changes={deliverable.changes} status={deliverable.status} />
        <span className="pf-delta__title">{deliverable.name}</span>
      </div>
      {details.map((detail) => (
        <p key={detail} className="pf-delta__detail">
          {detail}
        </p>
      ))}
    </li>
  );
}