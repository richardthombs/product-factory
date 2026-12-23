// SPDX-License-Identifier: GPL-3.0-or-later
import type {
  AcceptanceCriterionView,
  DeliverableView,
  EntityKind,
  EntityView,
  ProjectionViewModel,
  WorkPackageView,
} from "../contract/projectionViewModel.js";

/** The deliverables that hold an acceptance criterion, each with its work package, in work package then deliverable order. */
export function deliverablesHolding(projection: ProjectionViewModel, criterionId: string): Array<{ deliverable: DeliverableView; workPackage: WorkPackageView }> {
  return (projection.workPackages ?? []).flatMap((workPackage) =>
    workPackage.deliverables
      .filter((deliverable) => deliverable.criteria.some((criterion) => criterion.acceptanceCriterionId === criterionId))
      .map((deliverable) => ({ deliverable, workPackage })),
  );
}

export type IndexedEntity = {
  entity: EntityView;
  /** Parents from the product down to the immediate parent. */
  ancestors: EntityView[];
};

export type ProjectionCounts = {
  capabilities: number;
  features: number;
  requirements: number;
  acceptanceCriteria: number;
  tests: number;
  untestedAcceptanceCriteria: number;
};

export type ProjectionIndex = {
  entries: Map<string, IndexedEntity>;
  counts: ProjectionCounts;
};

export const ENTITY_KIND_LABELS: Record<EntityKind, string> = {
  product: "Product",
  capability: "Capability",
  feature: "Feature",
  requirement: "Requirement",
  acceptance_criterion: "Acceptance criterion",
  test: "Test",
};

export function indexProjection(projection: ProjectionViewModel): ProjectionIndex {
  const entries = new Map<string, IndexedEntity>();
  const counts: ProjectionCounts = {
    capabilities: 0,
    features: 0,
    requirements: 0,
    acceptanceCriteria: 0,
    tests: 0,
    untestedAcceptanceCriteria: 0,
  };

  const visit = (entity: EntityView, ancestors: EntityView[]) => {
    entries.set(entity.id, { entity, ancestors });
    switch (entity.kind) {
      case "capability":
        counts.capabilities += 1;
        break;
      case "feature":
        counts.features += 1;
        break;
      case "requirement":
        counts.requirements += 1;
        break;
      case "acceptance_criterion":
        counts.acceptanceCriteria += 1;
        if (isUntested(entity)) {
          counts.untestedAcceptanceCriteria += 1;
        }
        break;
      case "test":
        counts.tests += 1;
        break;
      case "product":
        break;
    }

    const path = [...ancestors, entity];
    for (const child of childrenOf(entity, projection)) {
      visit(child, path);
    }
  };

  visit(projection.product, []);
  return { entries, counts };
}

export function childrenOf(entity: EntityView, projection: ProjectionViewModel): EntityView[] {
  switch (entity.kind) {
    case "product":
      return projection.capabilities;
    case "capability":
      return entity.features;
    case "feature":
      return entity.requirements;
    case "requirement":
      return entity.acceptanceCriteria;
    case "acceptance_criterion":
      return entity.tests;
    case "test":
      return [];
  }
}

export function isUntested(criterion: AcceptanceCriterionView): boolean {
  return criterion.tests.length === 0;
}

/** Short, single-line label for an entity in lists and the tree. */
export function entitySummary(entity: EntityView): string {
  switch (entity.kind) {
    case "product":
    case "capability":
    case "feature":
      return entity.name;
    case "requirement":
      return entity.description;
    case "acceptance_criterion":
      return entity.text;
    case "test":
      return entity.description ?? entity.testName ?? entity.id;
  }
}

/** The recorded status of a capability or feature; other nodes have none. */
export function entityStatus(entity: EntityView): string | null {
  if (entity.kind === "capability" || entity.kind === "feature") {
    return entity.status;
  }
  // Requirements, acceptance criteria and test scenarios have no status, except when deprecated.
  return (entity.kind === "requirement" || entity.kind === "acceptance_criterion" || entity.kind === "test") && entity.deprecatedReason !== null
    ? "deprecated"
    : null;
}

/** Meaning of the entity's status from the projection glossary, or null when unknown or not applicable. */
export function statusDescription(entity: EntityView, projection: ProjectionViewModel): string | null {
  if (entity.kind === "capability") {
    return projection.glossary?.capabilityStatuses[entity.status] ?? null;
  }
  if (entity.kind === "feature") {
    return projection.glossary?.featureStatuses[entity.status] ?? null;
  }
  return entityStatus(entity) === "deprecated" ? projection.glossary?.featureStatuses.deprecated ?? null : null;
}
