// SPDX-License-Identifier: GPL-3.0-or-later
import { useMemo } from "react";
import type { ProjectionViewModel, WorkPackageView } from "../contract/projectionViewModel.js";
import { indexProjection } from "./projectionIndex.js";
import { OutOfDateBadge, WorkPackageDetails } from "./WorkPackageDetails.js";

export type WorkPackagesViewProps = {
  projection: ProjectionViewModel;
  /** The selected work package, if any. */
  selectedId?: string;
  onSelect: (id: string) => void;
  /** Opens an acceptance criterion in the product model view. */
  onOpenCriterion?: (id: string) => void;
};

/** Work packages in id order, comparing the numbers in their ids, so WP-010 comes after WP-009. */
export function workPackagesInOrder(projection: ProjectionViewModel): WorkPackageView[] {
  return [...(projection.workPackages ?? [])].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

/** "1 deliverable" or "3 deliverables". */
export function deliverableCount(workPackage: WorkPackageView): string {
  const count = workPackage.deliverables.length;
  return `${count} ${count === 1 ? "deliverable" : "deliverables"}`;
}

/**
 * The work packages view: every work package in a list beside the details of
 * the selected one. Like the product model view, it reads only the projection.
 */
export function WorkPackagesView({ projection, selectedId, onSelect, onOpenCriterion }: WorkPackagesViewProps) {
  const index = useMemo(() => indexProjection(projection), [projection]);
  const workPackages = workPackagesInOrder(projection);
  if (workPackages.length === 0) {
    return (
      <p className="pf-message pf-work-packages__empty">
        There are no work packages yet. Create one with <code>create-work-package</code>.
      </p>
    );
  }

  const selected = workPackages.find((workPackage) => workPackage.id === selectedId);
  return (
    <div className="pf-review__body">
      <nav className="pf-review__tree" aria-label="Work packages">
        <ul className="pf-work-packages">
          {workPackages.map((workPackage) => (
            <li key={workPackage.id} className="pf-work-packages__item" data-work-package-id={workPackage.id}>
              <button
                type="button"
                className="pf-tree__label"
                aria-current={workPackage.id === selectedId ? "true" : undefined}
                onClick={() => onSelect(workPackage.id)}
              >
                <span className="pf-tree__id">{workPackage.id}</span>
                <span className="pf-tree__summary">{workPackage.name}</span>
              </button>
              <span className="pf-work-packages__facts">
                {workPackage.outOfDate ? <OutOfDateBadge /> : null}
                {workPackage.size ? <span className="pf-badge pf-badge--size">{workPackage.size}</span> : null}
                <span className="pf-work-packages__count">{deliverableCount(workPackage)}</span>
              </span>
            </li>
          ))}
        </ul>
      </nav>
      <section className="pf-review__details" aria-label="Work package details">
        {selected ? (
          <WorkPackageDetails
            workPackage={selected}
            workPackages={workPackages}
            onSelect={onSelect}
            onOpenCriterion={onOpenCriterion}
            currentCriterion={(id) => {
              const entity = index.entries.get(id)?.entity;
              return entity?.kind === "acceptance_criterion" ? { text: entity.text, deprecatedReason: entity.deprecatedReason } : undefined;
            }}
          />
        ) : (
          <p className="pf-message">Choose a work package to see its details.</p>
        )}
      </section>
    </div>
  );
}
