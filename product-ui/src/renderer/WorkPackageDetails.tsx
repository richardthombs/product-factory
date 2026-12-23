// SPDX-License-Identifier: GPL-3.0-or-later
import type { DeliverableView, DeliveryEvidenceView, NodeTestStatusView, PlannedCriterionView, WorkPackageView } from "../contract/projectionViewModel.js";
import { StatusBadge } from "./Badges.js";
import { Changelog, Fact } from "./EntityDetails.js";
import { TestStatusPills } from "./TestResults.js";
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
  /** An acceptance criterion as it is now, to show how an out-of-date criterion has changed since it was planned. */
  currentCriterion?: (id: string) => CurrentCriterion | undefined;
};

/** An acceptance criterion's text, whether it is deprecated, and its test status, as they are now. */
export type CurrentCriterion = { text: string; deprecatedReason: string | null; testStatus?: NodeTestStatusView };

export function OutOfDateBadge() {
  return (
    <span className="pf-badge pf-badge--out-of-date" title="An acceptance criterion has changed since it was planned.">
      Out of date
    </span>
  );
}

/** "2 of 3 done": how many of a work package's deliverables are done, out of how many. */
export function deliverableProgress(workPackage: WorkPackageView): string {
  const done = workPackage.deliverables.filter((deliverable) => deliverable.status === "done").length;
  return `${done} of ${workPackage.deliverables.length} done`;
}

/** The work packages that depend on the given one, in the order given. */
export function workPackagesNeeding(id: string, workPackages: WorkPackageView[]): string[] {
  return workPackages.filter((candidate) => candidate.dependsOn.includes(id)).map((candidate) => candidate.id);
}

/** A work package's brief, size, links to other work packages, deliverables and changes. */
export function WorkPackageDetails({ workPackage, workPackages, onSelect, onOpenCriterion, currentCriterion }: WorkPackageDetailsProps) {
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
      <p className="pf-work-package__status">
        <StatusBadge status={workPackage.status} /> <span className="pf-work-packages__progress">{deliverableProgress(workPackage)}</span>{" "}
        <TestStatusPills testStatus={workPackage.testStatus} kind="feature" />
      </p>
      {workPackage.outOfDate ? (
        <p className="pf-details__notice pf-work-package__out-of-date">
          <OutOfDateBadge /> Some of its acceptance criteria have changed since they were planned.
        </p>
      ) : null}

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
          workPackage.deliverables.map((deliverable) => (
            <Deliverable key={deliverable.id} deliverable={deliverable} onOpenCriterion={onOpenCriterion} currentCriterion={currentCriterion} />
          ))
        )}
      </section>

      <section className="pf-details__section" aria-label="Changelog">
        <h3 className="pf-details__section-title">Changelog</h3>
        <Changelog changes={workPackage.changes} />
      </section>
    </article>
  );
}

function Deliverable({
  deliverable,
  onOpenCriterion,
  currentCriterion,
}: {
  deliverable: DeliverableView;
  onOpenCriterion?: (id: string) => void;
  currentCriterion?: (id: string) => CurrentCriterion | undefined;
}) {
  return (
    <section className={`pf-deliverable pf-deliverable--${deliverable.deliverableKind}`} data-deliverable-id={deliverable.id}>
      <h4 className="pf-deliverable__heading">
        <span className="pf-details__id">{deliverable.id}</span>{" "}
        <span className="pf-badge pf-badge--deliverable-kind">{DELIVERABLE_KIND_LABELS[deliverable.deliverableKind] ?? deliverable.deliverableKind}</span>{" "}
        <span className="pf-deliverable__name">{deliverable.name}</span>{" "}
        <span className="pf-deliverable__status">
          <StatusBadge status={deliverable.status} />
          {deliverable.deliverableKind === "criteria" ? (
            <>
              {" "}
              <TestStatusPills testStatus={deliverable.testStatus} kind="requirement" />
            </>
          ) : null}
        </span>
        {deliverable.outOfDate ? (
          <>
            {" "}
            <OutOfDateBadge />
          </>
        ) : null}
      </h4>
      <p className="pf-deliverable__description">{deliverable.description}</p>
      {deliverable.doneWhen ? (
        <p className="pf-deliverable__done-when">
          <strong>Done when:</strong> {deliverable.doneWhen}
        </p>
      ) : null}
      {deliverable.statusReason ? (
        <p className="pf-deliverable__status-reason">
          <strong>Status reason:</strong> {deliverable.statusReason}
        </p>
      ) : null}
      {deliverable.status === "done" && deliverable.evidence ? <Evidence evidence={deliverable.evidence} /> : null}
      {deliverable.deliverableKind === "criteria" ? (
        deliverable.criteria.length === 0 ? (
          <p className="pf-work-package__none">No acceptance criteria yet. Add them with <code>add-deliverable-criterion</code>.</p>
        ) : (
          <ul className="pf-criteria">
            {deliverable.criteria.map((criterion) => (
              <PlannedCriterion
                key={criterion.acceptanceCriterionId}
                criterion={criterion}
                onOpen={onOpenCriterion}
                current={currentCriterion?.(criterion.acceptanceCriterionId)}
              />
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
 * What showed a deliverable was done: the commit, and each test run used, with
 * its platform, whether it ran here or was imported, and whether it had
 * uncommitted changes.
 */
function Evidence({ evidence }: { evidence: DeliveryEvidenceView }) {
  return (
    <div className="pf-deliverable__evidence">
      <p>
        <strong>Done at:</strong> {evidence.commit ? <code title={evidence.commit}>{evidence.commit.slice(0, 7)}</code> : "an unknown commit"}
      </p>
      {evidence.runs.length > 0 ? (
        <ul className="pf-deliverable__runs">
          {evidence.runs.map((run) => (
            <li key={run.runId} data-run-id={run.runId}>
              <code>{run.runId}</code>: {run.platform ?? "unknown platform"}, {run.source === "local" ? "local" : `imported from ${run.source}`}
              {run.commit ? (
                <>
                  , at <code title={run.commit}>{run.commit.slice(0, 7)}</code>
                </>
              ) : null}
              {run.dirty ? ", with uncommitted changes" : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * An acceptance criterion in a deliverable: how it is to change, its text with
 * the differences from its starting point marked, and where it starts from.
 */
function PlannedCriterion({ criterion, onOpen, current }: { criterion: PlannedCriterionView; onOpen?: (id: string) => void; current?: CurrentCriterion }) {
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
        {current?.testStatus ? (
          <>
            {" "}
            <TestStatusPills testStatus={current.testStatus} kind="acceptance_criterion" />
          </>
        ) : null}
        {criterion.outOfDate ? (
          <>
            {" "}
            <OutOfDateBadge />
          </>
        ) : null}
      </p>
      <p className="pf-criterion__text">{change === "change" && before ? <TextDifference before={before.text} after={target.text} /> : target.text}</p>
      {target.deprecatedReason ? (
        <p className="pf-criterion__note">
          <strong>Deprecated:</strong> {target.deprecatedReason}
        </p>
      ) : null}
      <p className="pf-criterion__starting">
        {starting.source === "delivered" && starting.deliverableId
          ? (
            <>
              Compared with what <code>{starting.deliverableId}</code> delivered in <code>{starting.workPackageId}</code>
            </>
          )
          : starting.source === "unknown" || !starting.baseBranch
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
      {criterion.outOfDate ? <OutOfDate target={target.text} current={current} /> : null}
    </li>
  );
}

/** How an out-of-date criterion has changed since it was planned, and how to bring it up to date. */
function OutOfDate({ target, current }: { target: string; current?: CurrentCriterion }) {
  return (
    <div className="pf-criterion__out-of-date">
      {current?.deprecatedReason ? (
        <p className="pf-criterion__out-of-date-what">
          <strong>Deprecated since it was planned:</strong> {current.deprecatedReason}
        </p>
      ) : current ? (
        <>
          <p className="pf-criterion__out-of-date-what">
            <strong>Changed since it was planned.</strong> From the planned text to the text now:
          </p>
          <p className="pf-criterion__text">
            <TextDifference before={target} after={current.text} />
          </p>
        </>
      ) : (
        <p className="pf-criterion__out-of-date-what">
          <strong>Changed since it was planned.</strong>
        </p>
      )}
      <p className="pf-criterion__out-of-date-how">
        Bring it up to date with <code>update-deliverable-criterion</code>.
      </p>
    </div>
  );
}
