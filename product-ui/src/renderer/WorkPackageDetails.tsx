// SPDX-License-Identifier: GPL-3.0-or-later
import type { DeliverableView, PlannedCriterionView, WorkPackageView } from "../contract/projectionViewModel.js";
import { Changelog, Fact } from "./EntityDetails.js";
import { TextDifference } from "./TextDifference.js";

export const DELIVERABLE_KIND_LABELS: Record<string, string> = {
  criteria: "Criteria",
  task: "Task",
  owner_action: "Owner action",
};

export const CRITERION_CHANGE_LABELS: Record<string, string> = {
  add: "Add",
  change: "Change",
  remove: "Remove",
  none: "No change",
  unknown: "Change unknown",
};

export type WorkPackageDetailsProps = {
  workPackage: WorkPackageView;
  /** Every work package, to name linked ones and find those that depend on this one. */
  workPackages: WorkPackageView[];
  onSelect: (id: string) => void;
  /** Opens an acceptance criterion in the product model view. */
  onOpenCriterion?: (id: string) => void;
};

/** The work packages that depend on the given one, in the order given. */
export function workPackagesNeeding(id: string, workPackages: WorkPackageView[]): string[] {
  return workPackages.filter((candidate) => candidate.dependsOn.includes(id)).map((candidate) => candidate.id);
}

/** A work package's brief, size, links to other work packages, deliverables and changes. */
export function WorkPackageDetails({ workPackage, workPackages, onSelect, onOpenCriterion }: WorkPackageDetailsProps) {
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
          workPackage.deliverables.map((deliverable) => <Deliverable key={deliverable.id} deliverable={deliverable} onOpenCriterion={onOpenCriterion} />)
        )}
      </section>

      <section className="pf-details__section" aria-label="Changelog">
        <h3 className="pf-details__section-title">Changelog</h3>
        <Changelog changes={workPackage.changes} />
      </section>
    </article>
  );
}

function Deliverable({ deliverable, onOpenCriterion }: { deliverable: DeliverableView; onOpenCriterion?: (id: string) => void }) {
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
      {deliverable.deliverableKind === "criteria" ? (
        deliverable.criteria.length === 0 ? (
          <p className="pf-work-package__none">No acceptance criteria yet. Add them with <code>add-deliverable-criterion</code>.</p>
        ) : (
          <ul className="pf-criteria">
            {deliverable.criteria.map((criterion) => (
              <PlannedCriterion key={criterion.acceptanceCriterionId} criterion={criterion} onOpen={onOpenCriterion} />
            ))}
          </ul>
        )
      ) : null}
      <details className="pf-deliverable__changes">
        <summary>
          Changes to {deliverable.id} ({deliverable.changes.length})
        </summary>
        <Changelog changes={deliverable.changes} />
      </details>
    </section>
  );
}

/**
 * An acceptance criterion in a deliverable: how it is to change, its text with
 * the differences from its starting point marked, and where it starts from.
 */
function PlannedCriterion({ criterion, onOpen }: { criterion: PlannedCriterionView; onOpen?: (id: string) => void }) {
  const { acceptanceCriterionId: id, change, starting, target } = criterion;
  const before = starting.criterion;
  return (
    <li className={`pf-criterion pf-criterion--${change}`} data-criterion-id={id}>
      <p className="pf-criterion__heading">
        {onOpen ? (
          <button type="button" className="pf-link pf-criterion__id" onClick={() => onOpen(id)}>
            {id}
          </button>
        ) : (
          <span className="pf-criterion__id">{id}</span>
        )}{" "}
        <span className={`pf-badge pf-badge--change pf-badge--change-${change}`}>{CRITERION_CHANGE_LABELS[change] ?? change}</span>
      </p>
      <p className="pf-criterion__text">{change === "change" && before ? <TextDifference before={before.text} after={target.text} /> : target.text}</p>
      {target.deprecatedReason ? (
        <p className="pf-criterion__note">
          <strong>Deprecated:</strong> {target.deprecatedReason}
        </p>
      ) : null}
      <p className="pf-criterion__starting">
        {starting.source === "unknown" || !starting.baseBranch
          ? "The starting point is unknown, so the differences cannot be shown."
          : (
            <>
              Compared with <code>{starting.baseBranch}</code>
              {starting.commit ? (
                <>
                  {" "}at <code>{starting.commit.slice(0, 7)}</code>
                </>
              ) : null}
              {before ? null : ", where it did not exist yet"}
            </>
          )}
      </p>
    </li>
  );
}
