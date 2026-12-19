import type {
  AcceptanceCriterionView,
  EntityKind,
  EntityView,
  ProjectionViewModel,
} from "../contract/projectionViewModel.js";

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
  /** Acceptance criteria by verification state, across the whole product. */
  verification: { passing: number; failing: number; notVerified: number; noTest: number };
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
    verification: { passing: 0, failing: 0, notVerified: 0, noTest: 0 },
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
        switch (entity.verification.status) {
          case "passing":
            counts.verification.passing += 1;
            break;
          case "failing":
            counts.verification.failing += 1;
            break;
          case "not_verified":
            counts.verification.notVerified += 1;
            break;
          case "no_test":
            counts.verification.noTest += 1;
            break;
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

/**
 * The status to show. An implemented feature whose acceptance criteria are all
 * passing is shown as "verified", although that is never its recorded status.
 */
export function entityStatus(entity: EntityView): string | null {
  if (entity.kind === "feature") {
    return entity.verified ? "verified" : entity.status;
  }
  return entity.kind === "capability" ? entity.status : null;
}

/** Meaning of the entity's status from the projection glossary, or null when unknown or not applicable. */
export function statusDescription(entity: EntityView, projection: ProjectionViewModel): string | null {
  if (entity.kind === "capability") {
    return projection.glossary?.capabilityStatuses[entity.status] ?? null;
  }
  if (entity.kind === "feature") {
    return projection.glossary?.featureStatuses[entityStatus(entity) ?? entity.status] ?? null;
  }
  return null;
}
