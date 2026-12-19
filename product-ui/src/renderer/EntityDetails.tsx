import type { ReactNode } from "react";
import type { ChangeView, EntityView, ProjectionViewModel } from "../contract/projectionViewModel.js";
import { StatusBadge } from "./Badges.js";
import { FlakyBadge, TestResultSummary, VerificationBadge, VerificationCounts, formatAge } from "./TestResults.js";
import {
  childrenOf,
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
};

/** The selected entity, everything below it written as a document, and its changelog. */
export function EntityDetails({ projection, entry, onSelect, now = projection.generatedAt }: EntityDetailsProps) {
  const { entity, ancestors } = entry;
  const children = childrenOf(entity, projection);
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
      </h2>

      <EntityBody entity={entity} />

      <dl className="pf-details__facts">
        {entity.kind === "capability" || entity.kind === "feature" ? (
          <>
            <Fact label="Status">
              <StatusBadge status={entityStatus(entity) ?? entity.status} description={statusDescription(entity, projection)} />
              {entity.kind === "feature" && entity.verifiedFlaky ? <> <FlakyBadge /></> : null}
            </Fact>
            {entity.kind === "feature" && entity.verified ? (
              <Fact label="Recorded status">
                <StatusBadge status={entity.status} description={projection.glossary?.featureStatuses[entity.status] ?? null} />
              </Fact>
            ) : null}
            {entity.statusReason ? <Fact label="Status reason">{entity.statusReason}</Fact> : null}
          </>
        ) : null}
        {entity.kind === "feature" && entity.deprecatedReason ? (
          <Fact label="Deprecated reason">{entity.deprecatedReason}</Fact>
        ) : null}
        {entity.kind === "feature" || entity.kind === "requirement" ? (
          <Fact label="Acceptance criteria">
            <VerificationCounts counts={entity.verification} />
          </Fact>
        ) : null}
        {entity.kind === "acceptance_criterion" ? (
          <Fact label="Verification">
            <VerificationBadge verification={entity.verification} />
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
            <Fact label="Last result">
              <TestResultSummary results={entity.results} now={now} branch={branch} />
            </Fact>
            {entity.results.lastPassed && entity.results.lastResult?.status !== "passed" ? (
              <Fact label="Last passed">{formatAge(entity.results.lastPassed.finishedAt, now)}</Fact>
            ) : null}
            {entity.results.lastResult ? (
              <Fact label="Run">
                <code>{entity.results.lastResult.runId}</code>
                {entity.results.lastResult.commit ? (
                  <>
                    {" at "}
                    <code>{entity.results.lastResult.commit.slice(0, 7)}</code>
                  </>
                ) : null}
                {entity.results.lastResult.source ? ` (${entity.results.lastResult.source})` : null}
              </Fact>
            ) : null}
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

      {children.length > 0 ? (
        <section className="pf-details__section pf-doc" aria-label={`Contents of ${entity.id}`}>
          <h3 className="pf-details__section-title">Contents</h3>
          {children.map((child) => (
            <DocumentEntity key={child.id} entity={child} depth={0} projection={projection} onSelect={onSelect} now={now} />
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
};

/**
 * One descendant, written as part of a document rather than a tree: nothing is
 * indented, and its level is shown by heading size and the space around it.
 * Sections still nest in the DOM so the structure remains available to assistive technology.
 */
function DocumentEntity({ entity, depth, projection, onSelect, now }: DocumentEntityProps) {
  const idLink = (
    <button type="button" className="pf-link pf-doc__id" onClick={() => onSelect(entity.id)}>
      {entity.id}
    </button>
  );
  const descendants = childrenOf(entity, projection).map((child) => (
    <DocumentEntity key={child.id} entity={child} depth={depth + 1} projection={projection} onSelect={onSelect} now={now} />
  ));

  switch (entity.kind) {
    case "product":
    case "capability":
    case "feature": {
      const status = entityStatus(entity);
      return (
        <section className={`pf-doc__section pf-doc__section--${entity.kind}`} data-entity-id={entity.id}>
          <Heading depth={depth} className={`pf-doc__heading pf-doc__heading--${entity.kind}`}>
            {idLink} <span className="pf-doc__name">{entity.name}</span>
            {status ? (
              <>
                {" "}
                <StatusBadge status={status} description={statusDescription(entity, projection)} />
                {entity.kind === "feature" && entity.verifiedFlaky ? <> <FlakyBadge /></> : null}
              </>
            ) : null}
          </Heading>
          <p className="pf-doc__text">{entity.description}</p>
          {entity.kind === "feature" ? (
            <p className="pf-doc__counts">
              <VerificationCounts counts={entity.verification} />
            </p>
          ) : null}
          {descendants}
        </section>
      );
    }
    case "requirement":
      return (
        <section className="pf-doc__section pf-doc__section--requirement" data-entity-id={entity.id}>
          <Heading depth={depth} className="pf-doc__heading pf-doc__heading--requirement">
            Requirement {idLink}
          </Heading>
          <p className="pf-doc__text pf-doc__text--requirement">{entity.description}</p>
          <p className="pf-doc__counts">
            <VerificationCounts counts={entity.verification} />
          </p>
          {descendants}
        </section>
      );
    case "acceptance_criterion":
      return (
        <section className="pf-doc__section pf-doc__section--acceptance_criterion" data-entity-id={entity.id}>
          <p className="pf-doc__text">
            {idLink} {entity.text} <VerificationBadge verification={entity.verification} />
          </p>
          {descendants}
        </section>
      );
    case "test":
      return (
        <p className="pf-doc__test" data-entity-id={entity.id}>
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
        </p>
      );
  }
}

function Heading({ depth, className, children }: { depth: number; className: string; children: ReactNode }) {
  // The panel title is an h2 and section titles are h3, so descendants start at h4.
  const level = Math.min(4 + depth, 6);
  const Tag = `h${level}` as "h4" | "h5" | "h6";
  return <Tag className={className}>{children}</Tag>;
}

function Changelog({ changes }: { changes: ChangeView[] }) {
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

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pf-details__fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
