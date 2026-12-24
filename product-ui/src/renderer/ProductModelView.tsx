// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ProjectionViewModel } from "../contract/projectionViewModel.js";
import { EntityDetails } from "./EntityDetails.js";
import { ModelTree } from "./ModelTree.js";
import { indexProjection } from "./projectionIndex.js";
import { TestResultsNotice, TestStatusPills } from "./TestResults.js";
import { WorkPackagesView } from "./WorkPackagesView.js";
import { changedEntityCount, DeltaView } from "./DeltaView.js";
import { openTodoCount, TodosView, type TodoAction } from "./TodosView.js";

/** The views of the review page. */
export type ReviewView = "product_model" | "work_packages" | "branch_delta" | "todos";

export type ProductModelViewProps = {
  projection: ProjectionViewModel;
  /** Controlled selection. Omit to let the component manage selection itself. */
  selectedId?: string;
  /** Initial selection when uncontrolled. Defaults to the product. */
  defaultSelectedId?: string;
  onSelect?: (id: string) => void;
  /** Reference time for test result ages. Defaults to when the projection was generated. */
  now?: string;
  /** Controls shown at the top of the header, such as a refresh button. */
  headerActions?: ReactNode;
  /** Adds and changes todos; without it the Todos view only shows them. */
  onTodoAction?: TodoAction;
};

/**
 * Renders a projected product model: a summary header, a collapsible hierarchy
 * and a details panel for the selected entity. Its only input is the projection
 * view model; it never reads the event store, file system or server.
 */
export function ProductModelView({ projection, selectedId, defaultSelectedId, onSelect, now = projection.generatedAt, headerActions, onTodoAction }: ProductModelViewProps) {
  const index = useMemo(() => indexProjection(projection), [projection]);
  const [internalSelectedId, setInternalSelectedId] = useState(defaultSelectedId ?? projection.product.id);
  const [view, setView] = useState<ReviewView>("product_model");
  const [selectedWorkPackageId, setSelectedWorkPackageId] = useState<string | undefined>();
  const [selectedDeltaId, setSelectedDeltaId] = useState<string | undefined>();
  const [selectedTodoId, setSelectedTodoId] = useState<string | undefined>();

  const requestedId = selectedId ?? internalSelectedId;
  const entry = index.entries.get(requestedId) ?? index.entries.get(projection.product.id)!;

  // Show the start of each newly selected entity, wherever the previous one was scrolled to.
  const details = useRef<HTMLElement>(null);
  useEffect(() => {
    if (details.current) details.current.scrollTop = 0;
  }, [entry.entity.id]);

  const select = (id: string) => {
    setInternalSelectedId(id);
    onSelect?.(id);
  };

  const { counts } = index;
  const { source } = projection;

  return (
    <div className="pf-review">
      <header className="pf-review__header">
        {headerActions ? <div className="pf-review__actions">{headerActions}</div> : null}
        <div>
          <h1 className="pf-review__title">
            <button type="button" className="pf-link" onClick={() => select(projection.product.id)}>
              {projection.product.name}
            </button>
          </h1>
          <p className="pf-review__description">{projection.product.description}</p>
        </div>
        <dl className="pf-review__summary" aria-label="Projection summary">
          <SummaryItem label="Branch" value={source.branch ?? "unknown"} />
          <SummaryItem label="Capabilities" value={counts.capabilities} />
          <SummaryItem label="Features" value={counts.features} />
          <SummaryItem label="Requirements" value={counts.requirements} />
          <SummaryItem label="Acceptance criteria" value={counts.acceptanceCriteria} />
          <SummaryItem label="Tests" value={counts.tests} />
          <SummaryItem label="Test status" value={<TestStatusPills testStatus={projection.product.testStatus} kind="product" />} />
        </dl>
        <p className="pf-review__source">
          Last event <code>{source.lastEventId}</code> at {source.lastOccurredAt}
        </p>
        <div className="pf-review__views" role="group" aria-label="Views">
          <ViewButton view="product_model" current={view} onChoose={setView} label="Product model" />
          <ViewButton view="work_packages" current={view} onChoose={setView} label={`Work packages (${projection.workPackages?.length ?? 0})`} />
          <ViewButton view="branch_delta" current={view} onChoose={setView} label={`Branch delta (${changedEntityCount(projection.branchDelta)})`} />
          <ViewButton view="todos" current={view} onChoose={setView} label={`Todos (${openTodoCount(projection)})`} />
        </div>
      </header>
      {view === "todos" ? (
        <TodosView projection={projection} selectedId={selectedTodoId} onSelect={setSelectedTodoId} onTodoAction={onTodoAction} />
      ) : view === "branch_delta" ? (
        <DeltaView
          projection={projection}
          selectedId={selectedDeltaId}
          onSelect={setSelectedDeltaId}
          onOpenEntity={(id) => {
            setView("product_model");
            select(id);
          }}
          onOpenWorkPackage={(id) => {
            setSelectedWorkPackageId(id);
            setView("work_packages");
          }}
        />
      ) : view === "work_packages" ? (
        <WorkPackagesView
          projection={projection}
          selectedId={selectedWorkPackageId}
          onSelect={setSelectedWorkPackageId}
          onOpenCriterion={(id) => {
            setView("product_model");
            select(id);
          }}
        />
      ) : (
        <>
          <TestResultsNotice projection={projection} now={now} />
          <div className="pf-review__body">
            <nav className="pf-review__tree" aria-label="Product model">
              <ModelTree
                projection={projection}
                selectedId={entry.entity.id}
                onSelect={select}
                revealIds={entry.ancestors.map((ancestor) => ancestor.id)}
              />
            </nav>
            <section ref={details} className="pf-review__details" aria-label="Entity details">
              <EntityDetails
                projection={projection}
                entry={entry}
                onSelect={select}
                now={now}
                onOpenWorkPackage={(id) => {
                  setSelectedWorkPackageId(id);
                  setView("work_packages");
                }}
              />
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function ViewButton({ view, current, onChoose, label }: { view: ReviewView; current: ReviewView; onChoose: (view: ReviewView) => void; label: string }) {
  return (
    <button type="button" className="pf-review__view" aria-pressed={view === current} onClick={() => onChoose(view)}>
      {label}
    </button>
  );
}

function SummaryItem({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="pf-review__summary-item">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
