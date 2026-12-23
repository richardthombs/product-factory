// SPDX-License-Identifier: GPL-3.0-or-later
import type { BranchDeltaChangeView, BranchDeltaEntityView, BranchDeltaView, ProjectionViewModel } from "../contract/projectionViewModel.js";
import { StatusBadge } from "./Badges.js";
import { ENTITY_KIND_LABELS } from "./projectionIndex.js";

export type DeltaViewProps = {
  projection: ProjectionViewModel;
  /** Opens an entity in the product model view. */
  onOpenEntity?: (id: string) => void;
};

export const DELTA_CHANGE_LABELS: Record<BranchDeltaChangeView, string> = {
  added: "Added",
  changed: "Changed",
  moved: "Moved",
  deprecated: "Deprecated",
  status_changed: "Status changed",
};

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
  return count(delta.entities);
}

/**
 * The branch delta view: what the current branch changed in the product since
 * it left its base branch, each changed entity under its parents. Like the other
 * views, it reads only the projection.
 */
export function DeltaView({ projection, onOpenEntity }: DeltaViewProps) {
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
  return (
    <section className="pf-delta" aria-label="Branch delta">
      <p className="pf-delta__summary">
        Changes since this branch left {base}, the merge-base.
      </p>
      {delta.entities.length === 0 ? (
        <p className="pf-message pf-delta__empty" data-delta-status="empty">
          There are no changes to the product since this branch left {delta.baseBranch}.
        </p>
      ) : (
        <ul className="pf-delta__entities">
          {delta.entities.map((entity) => (
            <DeltaEntity key={entity.id} entity={entity} onOpenEntity={onOpenEntity} />
          ))}
        </ul>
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
        <span className="pf-delta__changes">
          {entity.changes.map((change) => (
            <span key={change} className={`pf-badge pf-badge--delta pf-badge--delta-${change}`}>
              {DELTA_CHANGE_LABELS[change]}
            </span>
          ))}
          {entity.status ? <StatusBadge status={entity.status} /> : null}
        </span>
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
