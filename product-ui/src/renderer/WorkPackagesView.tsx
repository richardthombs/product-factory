// SPDX-License-Identifier: GPL-3.0-or-later
import type { ProjectionViewModel, WorkPackageView } from "../contract/projectionViewModel.js";

export type WorkPackagesViewProps = {
  projection: ProjectionViewModel;
  /** The selected work package, if any. */
  selectedId?: string;
  onSelect: (id: string) => void;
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
export function WorkPackagesView({ projection, selectedId, onSelect }: WorkPackagesViewProps) {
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
                {workPackage.size ? <span className="pf-badge pf-badge--size">{workPackage.size}</span> : null}
                <span className="pf-work-packages__count">{deliverableCount(workPackage)}</span>
              </span>
            </li>
          ))}
        </ul>
      </nav>
      <section className="pf-review__details" aria-label="Work package details">
        {selected ? (
          <h2 className="pf-details__title">
            <span className="pf-details__id">{selected.id}</span> {selected.name}
          </h2>
        ) : (
          <p className="pf-message">Choose a work package to see its details.</p>
        )}
      </section>
    </div>
  );
}
