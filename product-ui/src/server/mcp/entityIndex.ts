// SPDX-License-Identifier: GPL-3.0-or-later
import type { DeliverableView, EntityKind, EntityView, ProjectionViewModel, WorkPackageView } from "../../contract/projectionViewModel.js";

/** Where an entity's deprecation comes from: the entity itself, or the requirement or acceptance criterion above it. */
export type IndexedDeprecation = { byId: string; reason: string };

/** The product model's entity types, and the work packages and deliverables that plan their delivery. */
export type IndexedKind = EntityKind | "work_package" | "deliverable";

export type IndexedEntity = {
  id: string;
  type: IndexedKind;
  view: EntityView | WorkPackageView | DeliverableView;
  /** From the product down to the entity's own parent. */
  parentIds: string[];
  childIds: string[];
  deprecation: IndexedDeprecation | null;
  /** The entity's name, or null for types without one. */
  name: string | null;
  /** Its description, or for an acceptance criterion its text; null when it has none. */
  body: string | null;
  /** Which field body is. */
  bodyField: "description" | "text";
  /** name and body in lower case, for searching. */
  nameLower: string;
  bodyLower: string;
};

export type EntityIndex = {
  byId: Map<string, IndexedEntity>;
  /** Every entity of each type, in id order. */
  byType: Map<IndexedKind, IndexedEntity[]>;
};

/** The product model's entity types, from the top of the tree down. */
export const ENTITY_TYPES: readonly EntityKind[] = ["product", "capability", "feature", "requirement", "acceptance_criterion", "test"];

/** Every type an entity can be looked up or listed as: the product model's, then work packages and deliverables. */
export const INDEXED_TYPES: readonly IndexedKind[] = [...ENTITY_TYPES, "work_package", "deliverable"];

/** How far down its tree each type sits. Work packages head a tree of their own, with deliverables beneath them. */
export const ENTITY_DEPTH: Record<IndexedKind, number> = { product: 0, capability: 1, feature: 2, requirement: 3, acceptance_criterion: 4, test: 5, work_package: 0, deliverable: 1 };

/** Orders ids of one type by their number, so REQ-1000 comes after REQ-999. */
export function compareIds(a: string, b: string): number {
  const number = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? Number.NaN);
  const byNumber = number(a) - number(b);
  return Number.isNaN(byNumber) || byNumber === 0 ? a.localeCompare(b) : byNumber;
}

/**
 * Every entity in a projection by id, with its parents and children. An
 * entity's deprecation follows the rule the commands use: its own, or else
 * that of the acceptance criterion or requirement above it. A capability is
 * deprecated when its status is.
 */
export function buildEntityIndex(model: ProjectionViewModel): EntityIndex {
  const byId = new Map<string, IndexedEntity>();
  const add = (view: EntityView, parentIds: string[], childIds: string[], deprecation: IndexedDeprecation | null): IndexedEntity => {
    const name = view.kind === "product" || view.kind === "capability" || view.kind === "feature" ? view.name : null;
    const body = view.kind === "acceptance_criterion" ? view.text : view.description;
    const entity: IndexedEntity = {
      id: view.id,
      type: view.kind,
      view,
      parentIds,
      childIds,
      deprecation,
      name,
      body,
      bodyField: view.kind === "acceptance_criterion" ? "text" : "description",
      nameLower: (name ?? "").toLowerCase(),
      bodyLower: (body ?? "").toLowerCase(),
    };
    byId.set(view.id, entity);
    return entity;
  };

  const product = model.product;
  /** Work packages and deliverables: named, with a brief or description. Only a deliverable can be deprecated. */
  const addPlanning = (view: WorkPackageView | DeliverableView, parentIds: string[], childIds: string[], name: string, body: string): void => {
    byId.set(view.id, {
      id: view.id,
      type: view.kind,
      view,
      parentIds,
      childIds,
      deprecation: view.kind === "deliverable" && view.deprecatedReason !== null ? { byId: view.id, reason: view.deprecatedReason } : null,
      name,
      body,
      bodyField: "description",
      nameLower: name.toLowerCase(),
      bodyLower: body.toLowerCase(),
    });
  };
  add(product, [], model.capabilities.map((capability) => capability.id), null);
  for (const capability of model.capabilities) {
    const capabilityParents = [product.id];
    const capabilityDeprecation = capability.status === "deprecated" ? { byId: capability.id, reason: capability.statusReason ?? "" } : null;
    add(capability, capabilityParents, capability.features.map((feature) => feature.id), capabilityDeprecation);
    for (const feature of capability.features) {
      const featureParents = [...capabilityParents, capability.id];
      const featureReason = feature.deprecatedReason ?? (feature.status === "deprecated" ? (feature.statusReason ?? "") : null);
      add(feature, featureParents, feature.requirements.map((requirement) => requirement.id), featureReason === null ? null : { byId: feature.id, reason: featureReason });
      for (const requirement of feature.requirements) {
        const requirementParents = [...featureParents, feature.id];
        const requirementDeprecation = requirement.deprecatedReason !== null ? { byId: requirement.id, reason: requirement.deprecatedReason } : null;
        add(requirement, requirementParents, requirement.acceptanceCriteria.map((criterion) => criterion.id), requirementDeprecation);
        for (const criterion of requirement.acceptanceCriteria) {
          const criterionParents = [...requirementParents, requirement.id];
          const criterionDeprecation = criterion.deprecatedReason !== null ? { byId: criterion.id, reason: criterion.deprecatedReason } : requirementDeprecation;
          add(criterion, criterionParents, criterion.tests.map((test) => test.id), criterionDeprecation);
          for (const test of criterion.tests) {
            add(test, [...criterionParents, criterion.id], [], test.deprecatedReason !== null ? { byId: test.id, reason: test.deprecatedReason } : criterionDeprecation);
          }
        }
      }
    }
  }

  for (const workPackage of model.workPackages ?? []) {
    addPlanning(workPackage, [], workPackage.deliverables.map((deliverable) => deliverable.id), workPackage.name, workPackage.brief);
    for (const deliverable of workPackage.deliverables) {
      addPlanning(deliverable, [workPackage.id], [], deliverable.name, deliverable.description);
    }
  }

  const byType = new Map<IndexedKind, IndexedEntity[]>(INDEXED_TYPES.map((type) => [type, []]));
  for (const entity of byId.values()) {
    byType.get(entity.type)!.push(entity);
  }
  for (const entities of byType.values()) {
    entities.sort((a, b) => compareIds(a.id, b.id));
  }
  return { byId, byType };
}
