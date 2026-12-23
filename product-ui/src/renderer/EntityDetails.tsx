// SPDX-License-Identifier: GPL-3.0-or-later
import { Fragment, type ReactNode } from "react";
import { formatPlatformList, formatPlatformName, type ChangeView, type EntityView, type ProjectionViewModel } from "../contract/projectionViewModel.js";
import { StatusBadge } from "./Badges.js";
import { NodeStatus } from "./NodeStatus.js";
import { TestResultSummary, TestStatusPills, formatAge } from "./TestResults.js";
import {
  childrenOf,
  deliverablesHolding,
  ENTITY_KIND_LABELS,
  entityStatus,
  isUntested,
  statusDescription,
  type IndexedEntity,
} from "./projectionIndex.js";

export type EntityDetailsProps = {
  projection: ProjectionViewModel;
  entry: IndexedEntity;
  onSelect: (id: string) => void;
  /** Reference time for result ages. Defaults to when the projection was generated. */
  now?: string;
  /** Opens a work package in the work packages view. */
  onOpenWorkPackage?: (id: string) => void;
  /** Shows only some of what is beneath the entity, each with a mark, as the delta page does. Omit to show everything. */
  filter?: DetailsFilter;
};

/** Limits a details panel to some of the items in it, and marks each one shown, as the delta page does with what a branch changed. */
export type DetailsFilter = {
  /** Whether an item beneath the selected one is shown. */
  shows: (id: string) => boolean;
  /** What to show beside an item's id, such as how a branch changed it. */
  mark: (id: string) => ReactNode;
  /** What to show after an item's text, such as what it was before a branch changed it. */
  note?: (id: string) => ReactNode;
};

/** The selected entity, everything below it written as a document, and its changelog. */
export function EntityDetails({ projection, entry, onSelect, now = projection.generatedAt, onOpenWorkPackage, filter }: EntityDetailsProps) {
  const { entity, ancestors } = entry;
  const children = childrenOf(entity, projection).filter((child) => !filter || filter.shows(child.id));
  const branch = projection.source.branch;

  return (
    <article className={`pf-details__entity pf-details__entity--${entity.kind}`} data-entity-id={entity.id}>
      {ancestors.length > 0 ? (
        <nav className="pf-details__breadcrumbs" aria-label="Parents">
          {ancestors.map((ancestor) => (
            <button key={ancestor.id} type="button" className="pf-link" onClick={() => onSelect(ancestor.id)}>
              {ancestor.id}
            </button>
          ))}
        </nav>
      ) : null}

      <p className="pf-details__kind">{ENTITY_KIND_LABELS[entity.kind]}</p>
      <h2 className="pf-details__title">
        <span className="pf-details__id">{entity.id}</span>
        {entity.kind === "product" || entity.kind === "capability" || entity.kind === "feature" ? (
          <span> — {entity.name}</span>
        ) : null}
        {filter ? <> {filter.mark(entity.id)}</> : null}
      </h2>

      <EntityBody entity={entity} />
      {filter?.note?.(entity.id)}

      <dl className="pf-details__facts">
        {entity.kind === "capability" || entity.kind === "feature" ? (
          <>
            <Fact label="Status">
              <StatusBadge status={entity.status} description={statusDescription(entity, projection)} />
            </Fact>
            {entity.statusReason ? <Fact label="Status reason">{entity.statusReason}</Fact> : null}
          </>
        ) : null}
        {(entity.kind === "requirement" || entity.kind === "acceptance_criterion" || entity.kind === "test") && entity.deprecatedReason ? (
          <Fact label="Status">
            <StatusBadge status="deprecated" description={statusDescription(entity, projection)} />
          </Fact>
        ) : null}
        {(entity.kind === "feature" || entity.kind === "requirement" || entity.kind === "acceptance_criterion" || entity.kind === "test") && entity.deprecatedReason ? (
          <Fact label="Deprecated reason">{entity.deprecatedReason}</Fact>
        ) : null}
        {entity.kind !== "test" ? (
          <Fact label="Test status">
            <TestStatusPills testStatus={entity.testStatus} kind={entity.kind} />
          </Fact>
        ) : null}
        {entity.kind === "test" ? (
          <>
            <Fact label="Scenario">{entity.description ?? "No description recorded"}</Fact>
            {entity.filePath ? (
              <Fact label="File">
                <code>{entity.filePath}</code>
              </Fact>
            ) : null}
            {entity.testName ? <Fact label="Test name">{entity.testName}</Fact> : null}
            {entity.excludedPlatforms.length > 0 ? (
              <Fact label="Excluded from">{formatPlatformList(entity.excludedPlatforms)}</Fact>
            ) : null}
            <Fact label="Last result">
              <TestResultSummary results={entity.results} now={now} branch={branch} />
            </Fact>
            {entity.results.map((results) => {
              // With more than one platform, each platform's facts are named after it.
              const on = entity.results.length > 1 && results.platform ? ` on ${formatPlatformName(results.platform)}` : "";
              const last = results.lastResult;
              return (
                <Fragment key={results.platform ?? "none"}>
                  {results.lastPassed && last?.status !== "passed" ? (
                    <Fact label={`Last passed${on}`}>{formatAge(results.lastPassed.finishedAt, now)}</Fact>
                  ) : null}
                  {last ? (
                    <Fact label={`Run${on}`}>
                      <code>{last.runId}</code>
                      {last.commit ? (
                        <>
                          {" at "}
                          <code>{last.commit.slice(0, 7)}</code>
                        </>
                      ) : null}
                      {last.source ? ` (${last.source})` : null}
                    </Fact>
                  ) : null}
                </Fragment>
              );
            })}
          </>
        ) : null}
        <Fact label="Revision">{entity.revision ? entity.revision.revision : "Unknown"}</Fact>
        <Fact label="Last affecting event">
          {entity.revision ? <code>{entity.revision.lastEventId}</code> : "Unknown"}
        </Fact>
      </dl>

      {entity.kind === "acceptance_criterion" && isUntested(entity) ? (
        <p className="pf-details__notice pf-details__notice--untested">
          No tests are linked to this acceptance criterion.
        </p>
      ) : null}

      {entity.kind === "acceptance_criterion" ? (
        <section className="pf-details__section" aria-label="Planning">
          <h3 className="pf-details__section-title">Planning</h3>
          <Planning projection={projection} criterionId={entity.id} onOpenWorkPackage={onOpenWorkPackage} />
        </section>
      ) : null}

      {children.length > 0 ? (
        <section className="pf-details__section pf-doc" aria-label={`Contents of ${entity.id}`}>
          <h3 className="pf-details__section-title">Contents</h3>
          {children.map((child) => (
            <DocumentEntity key={child.id} entity={child} depth={0} projection={projection} onSelect={onSelect} now={now} filter={filter} />
          ))}
        </section>
      ) : null}

      <section className="pf-details__section" aria-label="Changelog">
        <h3 className="pf-details__section-title">Changelog</h3>
        <Changelog changes={entity.changes ?? []} />
      </section>
    </article>
  );
}

type DocumentEntityProps = {
  entity: EntityView;
  /** 0 for the selected entity's children, 1 for grandchildren, and so on. */
  depth: number;
  projection: ProjectionViewModel;
  onSelect: (id: string) => void;
  now: string;
  filter?: DetailsFilter;
};

/**
 * One descendant, written as part of a document rather than a tree: nothing is
 * indented, and its level is shown by heading size and the space around it.
 * Sections still nest in the DOM so the structure remains available to assistive technology.
 */
function DocumentEntity({ entity, depth, projection, onSelect, now, filter }: DocumentEntityProps) {
  const idLink = (
    <>
      <button type="button" className="pf-link pf-doc__id" onClick={() => onSelect(entity.id)}>
        {entity.id}
      </button>
      {filter ? <> {filter.mark(entity.id)}</> : null}
    </>
  );
  const descendants = childrenOf(entity, projection)
    .filter((child) => !filter || filter.shows(child.id))
    .map((child) => <DocumentEntity key={child.id} entity={child} depth={depth + 1} projection={projection} onSelect={onSelect} now={now} filter={filter} />);

  switch (entity.kind) {
    case "product":
    case "capability":
    case "feature": {
      return (
        <section className={`pf-doc__section pf-doc__section--${entity.kind}`} data-entity-id={entity.id}>
          <Heading depth={depth} className={`pf-doc__heading pf-doc__heading--${entity.kind}`}>
            {idLink} <span className="pf-doc__name">{entity.name}</span> <NodeStatus entity={entity} projection={projection} />
          </Heading>
          <p className="pf-doc__text">{entity.description}</p>
          {filter?.note?.(entity.id)}
          {descendants}
        </section>
      );
    }
    case "requirement":
      return (
        <section className="pf-doc__section pf-doc__section--requirement" data-entity-id={entity.id}>
          <Heading depth={depth} className="pf-doc__heading pf-doc__heading--requirement">
            Requirement {idLink} <NodeStatus entity={entity} projection={projection} />
          </Heading>
          <p className="pf-doc__text pf-doc__text--requirement">{entity.description}</p>
          {filter?.note?.(entity.id)}
          {descendants}
        </section>
      );
    case "acceptance_criterion":
      return (
        <section className="pf-doc__section pf-doc__section--acceptance_criterion" data-entity-id={entity.id}>
          <p className="pf-doc__text">
            {idLink} {entity.text} <NodeStatus entity={entity} projection={projection} />
          </p>
          {filter?.note?.(entity.id)}
          {descendants}
        </section>
      );
    case "test":
      // A div, not a paragraph: results from several platforms are a list.
      return (
        <div className="pf-doc__test" data-entity-id={entity.id}>
          Tested by {idLink}{" "}
          {entity.description ? (
            <span className="pf-doc__test-name">{entity.description}</span>
          ) : (
            <>
              <span className="pf-doc__test-name">{entity.testName}</span>{" "}
              <code className="pf-doc__test-file">{entity.filePath}</code>
            </>
          )}{" "}
          <TestResultSummary results={entity.results} now={now} branch={projection.source.branch} />
          {filter?.note?.(entity.id)}
        </div>
      );
  }
}

function Heading({ depth, className, children }: { depth: number; className: string; children: ReactNode }) {
  // The panel title is an h2 and section titles are h3, so descendants start at h4.
  const level = Math.min(4 + depth, 6);
  const Tag = `h${level}` as "h4" | "h5" | "h6";
  return <Tag className={className}>{children}</Tag>;
}

export function Changelog({ changes }: { changes: ChangeView[] }) {
  if (changes.length === 0) {
    return <p className="pf-changelog__empty">No recorded changes.</p>;
  }

  return (
    <ol className="pf-changelog">
      {changes.map((change) => (
        <li key={change.eventId} className="pf-changelog__entry" data-event-id={change.eventId}>
          <p className="pf-changelog__summary">{change.summary}</p>
          {change.detail ? <p className="pf-changelog__detail">{change.detail}</p> : null}
          <p className="pf-changelog__meta">
            <time dateTime={change.occurredAt}>{formatTimestamp(change.occurredAt)}</time>
            {" · "}
            <code>{change.eventId}</code>
            {" · "}
            <span className="pf-changelog__actor">
              {change.actor.type}: {change.actor.id}
            </span>
          </p>
        </li>
      ))}
    </ol>
  );
}

/** "2026-12-19T12:34:33.635Z" becomes "2026-12-19 12:34 UTC". Locale-independent, so output is stable. */
function formatTimestamp(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  if (!match) {
    return value;
  }
  return `${match[1]} ${match[2]}${value.endsWith("Z") ? " UTC" : ""}`;
}

function EntityBody({ entity }: { entity: EntityView }) {
  switch (entity.kind) {
    case "product":
    case "capability":
    case "feature":
    case "requirement":
      return <p className="pf-details__description">{entity.description}</p>;
    case "acceptance_criterion":
      return <p className="pf-details__description">{entity.text}</p>;
    case "test":
      return null;
  }
}

/** The deliverables that hold an acceptance criterion, each with its work package, or that none does. */
function Planning({ projection, criterionId, onOpenWorkPackage }: { projection: ProjectionViewModel; criterionId: string; onOpenWorkPackage?: (id: string) => void }) {
  const holders = deliverablesHolding(projection, criterionId);
  if (holders.length === 0) {
    return <p className="pf-planning__none">Not in any deliverable.</p>;
  }
  const open = (id: string, label: string) =>
    onOpenWorkPackage ? (
      <button type="button" className="pf-link" onClick={() => onOpenWorkPackage(id)}>
        {label}
      </button>
    ) : (
      <span>{label}</span>
    );
  return (
    <ul className="pf-planning">
      {holders.map(({ deliverable, workPackage }) => (
        <li key={deliverable.id} className="pf-planning__holder" data-deliverable-id={deliverable.id}>
          In deliverable {open(workPackage.id, deliverable.id)} {deliverable.name}, of work package {open(workPackage.id, workPackage.id)} {workPackage.name}
        </li>
      ))}
    </ul>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pf-details__fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
