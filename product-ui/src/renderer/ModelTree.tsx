import { useEffect, useState } from "react";
import type { EntityKind, EntityView, ProjectionViewModel } from "../contract/projectionViewModel.js";
import { StatusBadge } from "./Badges.js";
import { childrenOf, entityStatus, entitySummary, statusDescription } from "./projectionIndex.js";
import { FlakyBadge, ResultBadge, VerificationBadge } from "./TestResults.js";

export type ModelTreeProps = {
  projection: ProjectionViewModel;
  selectedId: string;
  onSelect: (id: string) => void;
  /** Ancestors of the selected entity. They are expanded so the selection is visible. */
  revealIds?: string[];
};

/** Capabilities start expanded and features collapsed; requirements and below are expanded once reached. */
function expandedByDefault(kind: EntityKind): boolean {
  return kind !== "feature";
}

/** Collapsible hierarchy from capabilities down to tests. */
export function ModelTree({ projection, selectedId, onSelect, revealIds = [] }: ModelTreeProps) {
  // Only the user's own choices (and revealed ancestors) are stored; everything else follows the defaults.
  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  const revealKey = revealIds.join("|");
  useEffect(() => {
    if (revealIds.length === 0) {
      return;
    }
    setExpandedOverrides((current) => {
      if (revealIds.every((id) => current.get(id) === true)) {
        return current;
      }
      const next = new Map(current);
      revealIds.forEach((id) => next.set(id, true));
      return next;
    });
    // revealKey captures the contents of revealIds.
  }, [revealKey]);

  const isExpanded = (entity: EntityView) => expandedOverrides.get(entity.id) ?? expandedByDefault(entity.kind);

  const toggle = (entity: EntityView) => {
    setExpandedOverrides((current) => new Map(current).set(entity.id, !isExpanded(entity)));
  };

  const renderNode = (entity: EntityView) => {
    const children = childrenOf(entity, projection);
    const expanded = isExpanded(entity);
    const status = entityStatus(entity);

    return (
      <li key={entity.id} className={`pf-tree__item pf-tree__item--${entity.kind}`} data-entity-id={entity.id}>
        <div className="pf-tree__row">
          {children.length > 0 ? (
            <button
              type="button"
              className="pf-tree__toggle"
              aria-expanded={expanded}
              aria-label={`${expanded ? "Collapse" : "Expand"} ${entity.id}`}
              onClick={() => toggle(entity)}
            >
              {expanded ? "▾" : "▸"}
            </button>
          ) : (
            <span className="pf-tree__toggle pf-tree__toggle--leaf" aria-hidden="true" />
          )}
          <button
            type="button"
            className="pf-tree__label"
            aria-current={entity.id === selectedId ? "true" : undefined}
            onClick={() => onSelect(entity.id)}
          >
            <span className="pf-tree__id">{entity.id}</span>
            <span className="pf-tree__summary">{entitySummary(entity)}</span>
          </button>
          {status ? <StatusBadge status={status} description={statusDescription(entity, projection)} /> : null}
          {entity.kind === "feature" && entity.verifiedFlaky ? <FlakyBadge /> : null}
          {entity.kind === "acceptance_criterion" ? <VerificationBadge verification={entity.verification} /> : null}
          {entity.kind === "test" ? <ResultBadge results={entity.results} /> : null}
        </div>
        {children.length > 0 && expanded ? <ul className="pf-tree__children">{children.map(renderNode)}</ul> : null}
      </li>
    );
  };

  return <ul className="pf-tree__root">{projection.capabilities.map(renderNode)}</ul>;
}
