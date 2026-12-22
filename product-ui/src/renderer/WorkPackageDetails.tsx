// SPDX-License-Identifier: GPL-3.0-or-later
import type { DeliverableView, WorkPackageView } from "../contract/projectionViewModel.js";
import { Changelog, Fact } from "./EntityDetails.js";

export const DELIVERABLE_KIND_LABELS: Record<string, string> = {
  criteria: "Criteria",
  task: "Task",
  owner_action: "Owner action",
};

export type WorkPackageDetailsProps = {
  workPackage: WorkPackageView;
  /** Every work package, to name linked ones and find those that depend on this one. */
  workPackages: WorkPackageView[];
  onSelect: (id: string) => void;
};

/** The work packages that depend on the given one, in the order given. */
export function workPackagesNeeding(id: string, workPackages: WorkPackageView[]): string[] {
  return workPackages.filter((candidate) => candidate.dependsOn.includes(id)).map((candidate) => candidate.id);
}

/** A work package's brief, size, links to other work packages, deliverables and changes. */
export function WorkPackageDetails({ workPackage, workPackages, onSelect }: WorkPackageDetailsProps) {
  const names = new Map(workPackages.map((candidate) => [candidate.id, candidate.name]));
  const links: Array<{ label: string; ids: string[] }> = [
    { label: "Depends on", ids: workPackage.dependsOn },
    { label: "Needed by", ids: workPackagesNeeding(workPackage.id, workPackages) },
    { label: "Refers to for context", ids: workPackage.context },
  ];
  const linked = links.filter((link) => link.ids.length > 0);

  return (
    <article className="pf-details__entity pf-details__entity--work_package" data-work-package-id={workPackage.id}>
      <p className="pf-details__kind">Work package</p>
      <h2 className="pf-details__title">
        <span className="pf-details__id">{workPackage.id}</span>
        <span> — {workPackage.name}</span>
      </h2>

      <div className="pf-details__description pf-markdown pf-work-package__brief" dangerouslySetInnerHTML={{ __html: workPackage.briefHtml }} />

      <dl className="pf-details__facts">
        <Fact label="Size">{workPackage.size ?? "Not given"}</Fact>
        <Fact label="Revision">{workPackage.revision ? workPackage.revision.revision : "Unknown"}</Fact>
        <Fact label="Last affecting event">{workPackage.revision ? <code>{workPackage.revision.lastEventId}</code> : "Unknown"}</Fact>
      </dl>

      <section className="pf-details__section" aria-label="Links">
        <h3 className="pf-details__section-title">Links</h3>
        {linked.length === 0 ? (
          <p className="pf-work-package__none">No links to other work packages.</p>
        ) : (
          <dl className="pf-work-package__links">
            {linked.map((link) => (
              <div key={link.label} className="pf-work-package__link-group">
                <dt>{link.label}</dt>
                {link.ids.map((id) => (
                  <dd key={id}>
                    <button type="button" className="pf-link" onClick={() => onSelect(id)}>
                      {id}
                    </button>{" "}
                    {names.get(id) ?? ""}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        )}
      </section>

      <section className="pf-details__section" aria-label="Deliverables">
        <h3 className="pf-details__section-title">Deliverables</h3>
        {workPackage.deliverables.length === 0 ? (
          <p className="pf-work-package__none">No deliverables yet. Add one with <code>create-deliverable</code>.</p>
        ) : (
          workPackage.deliverables.map((deliverable) => <Deliverable key={deliverable.id} deliverable={deliverable} />)
        )}
      </section>

      <section className="pf-details__section" aria-label="Changelog">
        <h3 className="pf-details__section-title">Changelog</h3>
        <Changelog changes={workPackage.changes} />
      </section>
    </article>
  );
}

function Deliverable({ deliverable }: { deliverable: DeliverableView }) {
  return (
    <section className={`pf-deliverable pf-deliverable--${deliverable.deliverableKind}`} data-deliverable-id={deliverable.id}>
      <h4 className="pf-deliverable__heading">
        <span className="pf-details__id">{deliverable.id}</span>{" "}
        <span className="pf-badge pf-badge--deliverable-kind">{DELIVERABLE_KIND_LABELS[deliverable.deliverableKind] ?? deliverable.deliverableKind}</span>{" "}
        <span className="pf-deliverable__name">{deliverable.name}</span>
      </h4>
      <p className="pf-deliverable__description">{deliverable.description}</p>
      {deliverable.doneWhen ? (
        <p className="pf-deliverable__done-when">
          <strong>Done when:</strong> {deliverable.doneWhen}
        </p>
      ) : null}
    </section>
  );
}
