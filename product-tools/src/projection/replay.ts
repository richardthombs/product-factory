// SPDX-License-Identifier: GPL-3.0-or-later
import { DEFAULT_CAPABILITY_STATUS, DEFAULT_FEATURE_STATUS } from "../domain/status.js";
import { snapshotFromPayload, startingFromPayload } from "../domain/deliverables.js";
import type { EntityType } from "../schemas/events.js";
import type { LoadedEvent } from "../validation/types.js";
import type {
  AcceptanceCriterionState,
  CapabilityState,
  EntityRevisionMap,
  EntityRevisionState,
  FeatureState,
  ProductModelState,
  ProductState,
  RequirementState,
  TestState,
  WorkPackageState,
  DeliverableState,
  DeliverableCriterionState,
} from "./types.js";

type ReplayAccumulator = Omit<ProductModelState, "product"> & {
  product: ProductState | null;
};

export function replayEvents(events: LoadedEvent[]): ProductModelState {
  const replay = createReplay(events);
  const state = replay.state();
  if (!state) {
    throw new Error("Cannot replay events: product was never created");
  }
  return state;
}

/** A replay that can go on applying events one at a time, for checking each against the state before it. */
export type Replay = {
  /** The state so far, or null until the product has been created. It changes as events are applied. */
  state(): ProductModelState | null;
  apply(loaded: LoadedEvent): void;
};

/** Replays the given events, and lets more be applied after them without replaying from the start. */
export function createReplay(events: LoadedEvent[]): Replay {
  const state: ReplayAccumulator = {
    product: null,
    capabilities: new Map<string, CapabilityState>(),
    features: new Map<string, FeatureState>(),
    requirements: new Map<string, RequirementState>(),
    acceptanceCriteria: new Map<string, AcceptanceCriterionState>(),
    tests: new Map<string, TestState>(),
    workPackages: new Map<string, WorkPackageState>(),
    deliverables: new Map<string, DeliverableState>(),
    entityRevisions: createEntityRevisionMap(),
  };

  for (const loaded of events) {
    applyLoadedEvent(state, loaded);
  }

  return {
    state: () =>
      state.product
        ? {
            product: state.product,
            capabilities: state.capabilities,
            features: state.features,
            requirements: state.requirements,
            acceptanceCriteria: state.acceptanceCriteria,
            tests: state.tests,
            workPackages: state.workPackages,
            deliverables: state.deliverables,
            entityRevisions: state.entityRevisions,
          }
        : null,
    apply: (loaded) => applyLoadedEvent(state, loaded),
  };
}

export function getEntityRevision(
  state: ProductModelState,
  entityType: EntityType,
  entityId: string,
): EntityRevisionState | undefined {
  return state.entityRevisions[entityType].get(entityId);
}

export function requireEntityRevision(
  state: ProductModelState,
  entityType: EntityType,
  entityId: string,
): EntityRevisionState {
  const revision = getEntityRevision(state, entityType, entityId);
  if (!revision) {
    throw new Error(`Missing ${entityType} revision for '${entityId}'`);
  }
  return revision;
}

function applyLoadedEvent(state: ReplayAccumulator, { event, path }: LoadedEvent): void {
  switch (event.type) {
    case "ProductCreated": {
      state.product = {
        id: event.payload.product_id,
        name: event.payload.name,
        description: event.payload.description,
      };
      touchEntity(state.entityRevisions, "product", event.payload.product_id, event.id);
      break;
    }
    case "CapabilityAdded": {
      state.capabilities.set(event.payload.capability_id, {
        id: event.payload.capability_id,
        name: event.payload.name,
        description: event.payload.description,
        status: DEFAULT_CAPABILITY_STATUS,
        featureIds: [],
      });
      touchEntity(state.entityRevisions, "capability", event.payload.capability_id, event.id);
      break;
    }
    case "FeatureAdded": {
      const capability = state.capabilities.get(event.payload.capability_id);
      if (!capability) {
        throw new Error(
          `Cannot replay FeatureAdded from ${path}: missing capability '${event.payload.capability_id}'`,
        );
      }

      const nextFeature: FeatureState = {
        id: event.payload.feature_id,
        capabilityId: event.payload.capability_id,
        name: event.payload.name,
        description: event.payload.description,
        status: DEFAULT_FEATURE_STATUS,
        requirementIds: [],
      };

      state.features.set(nextFeature.id, nextFeature);
      capability.featureIds = [...capability.featureIds, nextFeature.id].sort();
      touchEntity(state.entityRevisions, "feature", nextFeature.id, event.id);
      touchEntity(state.entityRevisions, "capability", capability.id, event.id);
      break;
    }
    case "RequirementAdded": {
      const feature = state.features.get(event.payload.feature_id);
      if (!feature) {
        throw new Error(
          `Cannot replay RequirementAdded from ${path}: missing feature '${event.payload.feature_id}'`,
        );
      }

      const nextRequirement: RequirementState = {
        id: event.payload.requirement_id,
        featureId: event.payload.feature_id,
        description: event.payload.description,
        acceptanceCriterionIds: [],
      };

      state.requirements.set(nextRequirement.id, nextRequirement);
      feature.requirementIds = [...feature.requirementIds, nextRequirement.id].sort();
      touchEntity(state.entityRevisions, "requirement", nextRequirement.id, event.id);
      touchEntity(state.entityRevisions, "feature", feature.id, event.id);
      break;
    }
    case "AcceptanceCriterionAdded": {
      const requirement = state.requirements.get(event.payload.requirement_id);
      if (!requirement) {
        throw new Error(
          `Cannot replay AcceptanceCriterionAdded from ${path}: missing requirement '${event.payload.requirement_id}'`,
        );
      }

      const nextAcceptanceCriterion: AcceptanceCriterionState = {
        id: event.payload.acceptance_criterion_id,
        requirementId: event.payload.requirement_id,
        text: event.payload.text,
      };

      state.acceptanceCriteria.set(nextAcceptanceCriterion.id, nextAcceptanceCriterion);
      requirement.acceptanceCriterionIds = [...requirement.acceptanceCriterionIds, nextAcceptanceCriterion.id].sort();
      touchEntity(state.entityRevisions, "acceptance_criterion", nextAcceptanceCriterion.id, event.id);
      touchEntity(state.entityRevisions, "requirement", requirement.id, event.id);
      break;
    }
    case "FeatureChanged": {
      const feature = state.features.get(event.payload.feature_id);
      if (!feature) {
        throw new Error(
          `Cannot replay FeatureChanged from ${path}: missing feature '${event.payload.feature_id}'`,
        );
      }

      feature.name = event.payload.name ?? feature.name;
      feature.description = event.payload.description ?? feature.description;
      touchEntity(state.entityRevisions, "feature", feature.id, event.id);
      break;
    }
    case "ProductChanged": {
      const product = state.product;
      if (!product || product.id !== event.payload.product_id) {
        throw new Error(`Cannot replay ProductChanged from ${path}: missing product '${event.payload.product_id}'`);
      }
      product.name = event.payload.name ?? product.name;
      product.description = event.payload.description ?? product.description;
      touchEntity(state.entityRevisions, "product", product.id, event.id);
      break;
    }
    case "CapabilityChanged": {
      const capability = state.capabilities.get(event.payload.capability_id);
      if (!capability) {
        throw new Error(
          `Cannot replay CapabilityChanged from ${path}: missing capability '${event.payload.capability_id}'`,
        );
      }

      capability.name = event.payload.name ?? capability.name;
      capability.description = event.payload.description ?? capability.description;
      touchEntity(state.entityRevisions, "capability", capability.id, event.id);
      break;
    }
    case "RequirementChanged": {
      const requirement = state.requirements.get(event.payload.requirement_id);
      if (!requirement) {
        throw new Error(
          `Cannot replay RequirementChanged from ${path}: missing requirement '${event.payload.requirement_id}'`,
        );
      }

      requirement.description = event.payload.description;
      touchEntity(state.entityRevisions, "requirement", requirement.id, event.id);
      break;
    }
    case "AcceptanceCriterionChanged": {
      const acceptanceCriterion = state.acceptanceCriteria.get(event.payload.acceptance_criterion_id);
      if (!acceptanceCriterion) {
        throw new Error(
          `Cannot replay AcceptanceCriterionChanged from ${path}: missing acceptance criterion '${event.payload.acceptance_criterion_id}'`,
        );
      }

      acceptanceCriterion.text = event.payload.text;
      touchEntity(state.entityRevisions, "acceptance_criterion", acceptanceCriterion.id, event.id);
      break;
    }
    case "FeatureMovedToCapability": {
      const feature = state.features.get(event.payload.feature_id);
      if (!feature) {
        throw new Error(
          `Cannot replay FeatureMovedToCapability from ${path}: missing feature '${event.payload.feature_id}'`,
        );
      }

      const targetCapability = state.capabilities.get(event.payload.capability_id);
      if (!targetCapability) {
        throw new Error(
          `Cannot replay FeatureMovedToCapability from ${path}: missing capability '${event.payload.capability_id}'`,
        );
      }

      const currentCapability = state.capabilities.get(feature.capabilityId);
      if (!currentCapability) {
        throw new Error(
          `Cannot replay FeatureMovedToCapability from ${path}: missing current capability '${feature.capabilityId}'`,
        );
      }

      currentCapability.featureIds = currentCapability.featureIds.filter((featureId) => featureId !== feature.id);
      targetCapability.featureIds = [...targetCapability.featureIds, feature.id].sort();
      feature.capabilityId = targetCapability.id;
      touchEntity(state.entityRevisions, "feature", feature.id, event.id);
      touchEntity(state.entityRevisions, "capability", currentCapability.id, event.id);
      touchEntity(state.entityRevisions, "capability", targetCapability.id, event.id);
      break;
    }
    case "RequirementMovedToFeature": {
      const requirement = state.requirements.get(event.payload.requirement_id);
      if (!requirement) {
        throw new Error(`Cannot replay RequirementMovedToFeature from ${path}: missing requirement '${event.payload.requirement_id}'`);
      }
      const targetFeature = state.features.get(event.payload.feature_id);
      if (!targetFeature) {
        throw new Error(`Cannot replay RequirementMovedToFeature from ${path}: missing feature '${event.payload.feature_id}'`);
      }
      const currentFeature = state.features.get(requirement.featureId);
      if (!currentFeature) {
        throw new Error(`Cannot replay RequirementMovedToFeature from ${path}: missing current feature '${requirement.featureId}'`);
      }

      // The requirement keeps its id, acceptance criteria and test scenarios; only its feature changes.
      currentFeature.requirementIds = currentFeature.requirementIds.filter((requirementId) => requirementId !== requirement.id);
      targetFeature.requirementIds = [...targetFeature.requirementIds, requirement.id].sort();
      requirement.featureId = targetFeature.id;
      touchEntity(state.entityRevisions, "requirement", requirement.id, event.id);
      touchEntity(state.entityRevisions, "feature", currentFeature.id, event.id);
      touchEntity(state.entityRevisions, "feature", targetFeature.id, event.id);
      break;
    }
    case "AcceptanceCriterionMovedToRequirement": {
      const acceptanceCriterion = state.acceptanceCriteria.get(event.payload.acceptance_criterion_id);
      if (!acceptanceCriterion) {
        throw new Error(`Cannot replay AcceptanceCriterionMovedToRequirement from ${path}: missing acceptance criterion '${event.payload.acceptance_criterion_id}'`);
      }
      const targetRequirement = state.requirements.get(event.payload.requirement_id);
      if (!targetRequirement) {
        throw new Error(`Cannot replay AcceptanceCriterionMovedToRequirement from ${path}: missing requirement '${event.payload.requirement_id}'`);
      }
      const currentRequirement = state.requirements.get(acceptanceCriterion.requirementId);
      if (!currentRequirement) {
        throw new Error(`Cannot replay AcceptanceCriterionMovedToRequirement from ${path}: missing current requirement '${acceptanceCriterion.requirementId}'`);
      }

      // The acceptance criterion keeps its id and test scenarios; only its requirement changes.
      currentRequirement.acceptanceCriterionIds = currentRequirement.acceptanceCriterionIds.filter((id) => id !== acceptanceCriterion.id);
      targetRequirement.acceptanceCriterionIds = [...targetRequirement.acceptanceCriterionIds, acceptanceCriterion.id].sort();
      acceptanceCriterion.requirementId = targetRequirement.id;
      touchEntity(state.entityRevisions, "acceptance_criterion", acceptanceCriterion.id, event.id);
      touchEntity(state.entityRevisions, "requirement", currentRequirement.id, event.id);
      touchEntity(state.entityRevisions, "requirement", targetRequirement.id, event.id);
      break;
    }
    case "TestMovedToAcceptanceCriterion": {
      const test = state.tests.get(event.payload.test_id);
      if (!test) {
        throw new Error(`Cannot replay TestMovedToAcceptanceCriterion from ${path}: missing test '${event.payload.test_id}'`);
      }
      const targetAcceptanceCriterion = state.acceptanceCriteria.get(event.payload.acceptance_criterion_id);
      if (!targetAcceptanceCriterion) {
        throw new Error(`Cannot replay TestMovedToAcceptanceCriterion from ${path}: missing acceptance criterion '${event.payload.acceptance_criterion_id}'`);
      }
      const currentAcceptanceCriterionId = test.acceptanceCriterionId;
      if (!state.acceptanceCriteria.has(currentAcceptanceCriterionId)) {
        throw new Error(`Cannot replay TestMovedToAcceptanceCriterion from ${path}: missing current acceptance criterion '${currentAcceptanceCriterionId}'`);
      }

      // The test scenario keeps its id, so its results move with it.
      test.acceptanceCriterionId = targetAcceptanceCriterion.id;
      touchEntity(state.entityRevisions, "test", test.id, event.id);
      touchEntity(state.entityRevisions, "acceptance_criterion", currentAcceptanceCriterionId, event.id);
      touchEntity(state.entityRevisions, "acceptance_criterion", targetAcceptanceCriterion.id, event.id);
      break;
    }
    case "FeatureDeprecated": {
      const feature = state.features.get(event.payload.feature_id);
      if (!feature) {
        throw new Error(
          `Cannot replay FeatureDeprecated from ${path}: missing feature '${event.payload.feature_id}'`,
        );
      }

      feature.status = "deprecated";
      feature.deprecatedReason = event.payload.reason;
      feature.statusReason = event.payload.reason;
      touchEntity(state.entityRevisions, "feature", feature.id, event.id);
      break;
    }
    case "FeatureStatusChanged": {
      const feature = state.features.get(event.payload.feature_id);
      if (!feature) {
        throw new Error(
          `Cannot replay FeatureStatusChanged from ${path}: missing feature '${event.payload.feature_id}'`,
        );
      }

      feature.status = event.payload.status;
      feature.statusReason = event.payload.reason;
      if (event.payload.status !== "deprecated") {
        delete feature.deprecatedReason;
      }
      touchEntity(state.entityRevisions, "feature", feature.id, event.id);
      break;
    }
    case "RequirementDeprecated": {
      const entity = state.requirements.get(event.payload.requirement_id);
      if (!entity) {
        throw new Error(`Cannot replay RequirementDeprecated from ${path}: missing requirement '${event.payload.requirement_id}'`);
      }
      entity.deprecatedReason = event.payload.reason;
      touchEntity(state.entityRevisions, "requirement", entity.id, event.id);
      break;
    }
    case "AcceptanceCriterionDeprecated": {
      const entity = state.acceptanceCriteria.get(event.payload.acceptance_criterion_id);
      if (!entity) {
        throw new Error(`Cannot replay AcceptanceCriterionDeprecated from ${path}: missing acceptance criterion '${event.payload.acceptance_criterion_id}'`);
      }
      entity.deprecatedReason = event.payload.reason;
      touchEntity(state.entityRevisions, "acceptance_criterion", entity.id, event.id);
      break;
    }
    case "TestDeprecated": {
      const entity = state.tests.get(event.payload.test_id);
      if (!entity) {
        throw new Error(`Cannot replay TestDeprecated from ${path}: missing test '${event.payload.test_id}'`);
      }
      entity.deprecatedReason = event.payload.reason;
      touchEntity(state.entityRevisions, "test", entity.id, event.id);
      break;
    }
    case "CapabilityStatusChanged": {
      const capability = state.capabilities.get(event.payload.capability_id);
      if (!capability) {
        throw new Error(
          `Cannot replay CapabilityStatusChanged from ${path}: missing capability '${event.payload.capability_id}'`,
        );
      }

      capability.status = event.payload.status;
      capability.statusReason = event.payload.reason;
      touchEntity(state.entityRevisions, "capability", capability.id, event.id);
      break;
    }
    case "TestCreated": {
      const acceptanceCriterion = state.acceptanceCriteria.get(event.payload.acceptance_criterion_id);
      if (!acceptanceCriterion) {
        throw new Error(
          `Cannot replay TestCreated from ${path}: missing acceptance criterion '${event.payload.acceptance_criterion_id}'`,
        );
      }

      const nextTest: TestState = {
        id: event.payload.test_id,
        acceptanceCriterionId: acceptanceCriterion.id,
        ...(event.payload.description !== undefined ? { description: event.payload.description } : {}),
        ...(event.payload.file_path !== undefined ? { filePath: event.payload.file_path } : {}),
        ...(event.payload.test_name !== undefined ? { testName: event.payload.test_name } : {}),
        ...(event.payload.excluded_platforms !== undefined ? { excludedPlatforms: [...event.payload.excluded_platforms] } : {}),
      };

      state.tests.set(nextTest.id, nextTest);
      touchEntity(state.entityRevisions, "test", nextTest.id, event.id);
      touchEntity(state.entityRevisions, "acceptance_criterion", acceptanceCriterion.id, event.id);
      break;
    }
    case "TestChanged": {
      const test = state.tests.get(event.payload.test_id);
      if (!test) {
        throw new Error(`Cannot replay TestChanged from ${path}: missing test '${event.payload.test_id}'`);
      }

      if (event.payload.description !== undefined) {
        test.description = event.payload.description;
      }
      if (event.payload.excluded_platforms !== undefined) {
        if (event.payload.excluded_platforms.length > 0) {
          test.excludedPlatforms = [...event.payload.excluded_platforms];
        } else {
          delete test.excludedPlatforms;
        }
      }
      touchEntity(state.entityRevisions, "test", test.id, event.id);
      break;
    }
    case "WorkPackageAdded": {
      state.workPackages.set(event.payload.work_package_id, {
        id: event.payload.work_package_id,
        name: event.payload.name,
        brief: event.payload.brief,
        ...(event.payload.size !== undefined ? { size: event.payload.size } : {}),
        dependsOn: [],
        context: [],
        deliverableIds: [],
      });
      touchEntity(state.entityRevisions, "work_package", event.payload.work_package_id, event.id);
      break;
    }
    case "WorkPackageChanged": {
      const workPackage = requireWorkPackage(state, event.payload.work_package_id, event.type, path);
      workPackage.name = event.payload.name ?? workPackage.name;
      workPackage.brief = event.payload.brief ?? workPackage.brief;
      if (event.payload.size !== undefined) {
        workPackage.size = event.payload.size;
      }
      touchEntity(state.entityRevisions, "work_package", workPackage.id, event.id);
      break;
    }
    case "WorkPackageDependencyAdded":
    case "WorkPackageDependencyRemoved": {
      const workPackage = requireWorkPackage(state, event.payload.work_package_id, event.type, path);
      requireWorkPackage(state, event.payload.depends_on_work_package_id, event.type, path);
      workPackage.dependsOn = withLink(workPackage.dependsOn, event.payload.depends_on_work_package_id, event.type === "WorkPackageDependencyAdded");
      // Only the work package that depends changes; the one it depends on does not.
      touchEntity(state.entityRevisions, "work_package", workPackage.id, event.id);
      break;
    }
    case "WorkPackageContextAdded":
    case "WorkPackageContextRemoved": {
      const workPackage = requireWorkPackage(state, event.payload.work_package_id, event.type, path);
      requireWorkPackage(state, event.payload.context_work_package_id, event.type, path);
      workPackage.context = withLink(workPackage.context, event.payload.context_work_package_id, event.type === "WorkPackageContextAdded");
      touchEntity(state.entityRevisions, "work_package", workPackage.id, event.id);
      break;
    }
    // Deliverable events change the deliverable's revision only: never the work
    // package's, and never an acceptance criterion's, so planning does not make
    // the specification look changed.
    case "DeliverableAdded": {
      const workPackage = requireWorkPackage(state, event.payload.work_package_id, event.type, path);
      state.deliverables.set(event.payload.deliverable_id, {
        id: event.payload.deliverable_id,
        workPackageId: workPackage.id,
        kind: event.payload.kind,
        name: event.payload.name,
        description: event.payload.description,
        ...(event.payload.done_when !== undefined ? { doneWhen: event.payload.done_when } : {}),
        criteria: [],
        status: "not_started",
      });
      workPackage.deliverableIds = withLink(workPackage.deliverableIds, event.payload.deliverable_id, true);
      touchEntity(state.entityRevisions, "deliverable", event.payload.deliverable_id, event.id);
      break;
    }
    case "DeliverableDeprecated": {
      const deliverable = requireDeliverable(state, event.payload.deliverable_id, event.type, path);
      deliverable.deprecatedReason = event.payload.reason;
      touchEntity(state.entityRevisions, "deliverable", deliverable.id, event.id);
      break;
    }
    case "WorkPackageDelivered": {
      const workPackage = requireWorkPackage(state, event.payload.work_package_id, event.type, path);
      workPackage.delivered = event.payload.evidence;
      touchEntity(state.entityRevisions, "work_package", workPackage.id, event.id);
      break;
    }
    case "DeliverableStatusChanged": {
      const deliverable = requireDeliverable(state, event.payload.deliverable_id, event.type, path);
      deliverable.status = event.payload.status;
      deliverable.statusReason = event.payload.reason;
      deliverable.evidence = event.payload.evidence;
      touchEntity(state.entityRevisions, "deliverable", deliverable.id, event.id);
      break;
    }
    case "DeliverableChanged": {
      const deliverable = requireDeliverable(state, event.payload.deliverable_id, event.type, path);
      deliverable.name = event.payload.name ?? deliverable.name;
      deliverable.description = event.payload.description ?? deliverable.description;
      deliverable.doneWhen = event.payload.done_when ?? deliverable.doneWhen;
      touchEntity(state.entityRevisions, "deliverable", deliverable.id, event.id);
      break;
    }
    case "DeliverableMovedToWorkPackage": {
      const deliverable = requireDeliverable(state, event.payload.deliverable_id, event.type, path);
      const target = requireWorkPackage(state, event.payload.work_package_id, event.type, path);
      const current = requireWorkPackage(state, deliverable.workPackageId, event.type, path);
      current.deliverableIds = withLink(current.deliverableIds, deliverable.id, false);
      target.deliverableIds = withLink(target.deliverableIds, deliverable.id, true);
      deliverable.workPackageId = target.id;
      touchEntity(state.entityRevisions, "deliverable", deliverable.id, event.id);
      break;
    }
    case "DeliverableCriterionAdded": {
      const deliverable = requireDeliverable(state, event.payload.deliverable_id, event.type, path);
      if (!state.acceptanceCriteria.has(event.payload.acceptance_criterion_id)) {
        throw new Error(`Cannot replay ${event.type} from ${path}: missing acceptance criterion '${event.payload.acceptance_criterion_id}'`);
      }
      deliverable.criteria = withCriterion(deliverable.criteria, {
        acceptanceCriterionId: event.payload.acceptance_criterion_id,
        starting: startingFromPayload(event.payload.starting),
        target: snapshotFromPayload(event.payload.target),
      });
      touchEntity(state.entityRevisions, "deliverable", deliverable.id, event.id);
      break;
    }
    case "DeliverableCriterionUpdated": {
      const deliverable = requireDeliverable(state, event.payload.deliverable_id, event.type, path);
      const criterion = deliverable.criteria.find((candidate) => candidate.acceptanceCriterionId === event.payload.acceptance_criterion_id);
      if (!criterion) {
        throw new Error(`Cannot replay ${event.type} from ${path}: deliverable '${deliverable.id}' does not contain '${event.payload.acceptance_criterion_id}'`);
      }
      // Only the target moves on; where the work starts from stays as recorded.
      criterion.target = snapshotFromPayload(event.payload.target);
      touchEntity(state.entityRevisions, "deliverable", deliverable.id, event.id);
      break;
    }
    case "DeliverableCriterionRemoved": {
      const deliverable = requireDeliverable(state, event.payload.deliverable_id, event.type, path);
      deliverable.criteria = deliverable.criteria.filter((criterion) => criterion.acceptanceCriterionId !== event.payload.acceptance_criterion_id);
      touchEntity(state.entityRevisions, "deliverable", deliverable.id, event.id);
      break;
    }
    case "DeliverableCriterionMoved": {
      const from = requireDeliverable(state, event.payload.from_deliverable_id, event.type, path);
      const to = requireDeliverable(state, event.payload.to_deliverable_id, event.type, path);
      const moved = from.criteria.find((criterion) => criterion.acceptanceCriterionId === event.payload.acceptance_criterion_id);
      if (!moved) {
        throw new Error(`Cannot replay ${event.type} from ${path}: deliverable '${from.id}' does not contain '${event.payload.acceptance_criterion_id}'`);
      }
      // What was recorded when the criterion was added moves with it.
      from.criteria = from.criteria.filter((criterion) => criterion !== moved);
      to.criteria = withCriterion(to.criteria, moved);
      touchEntity(state.entityRevisions, "deliverable", from.id, event.id);
      touchEntity(state.entityRevisions, "deliverable", to.id, event.id);
      break;
    }
    default: {
      assertNever(event);
    }
  }
}

function requireWorkPackage(state: ReplayAccumulator, id: string, eventType: string, path: string): WorkPackageState {
  const workPackage = state.workPackages.get(id);
  if (!workPackage) {
    throw new Error(`Cannot replay ${eventType} from ${path}: missing work package '${id}'`);
  }
  return workPackage;
}

/** A list of linked ids with one added or removed, kept in id order. */
function withLink(ids: string[], id: string, add: boolean): string[] {
  return add ? [...new Set([...ids, id])].sort() : ids.filter((existing) => existing !== id);
}

function requireDeliverable(state: ReplayAccumulator, id: string, eventType: string, path: string): DeliverableState {
  const deliverable = state.deliverables.get(id);
  if (!deliverable) {
    throw new Error(`Cannot replay ${eventType} from ${path}: missing deliverable '${id}'`);
  }
  return deliverable;
}

/** A deliverable's criteria with one added, kept in id order. */
function withCriterion(criteria: DeliverableCriterionState[], added: DeliverableCriterionState): DeliverableCriterionState[] {
  return [...criteria.filter((criterion) => criterion.acceptanceCriterionId !== added.acceptanceCriterionId), added]
    .sort((a, b) => a.acceptanceCriterionId.localeCompare(b.acceptanceCriterionId));
}

function createEntityRevisionMap(): EntityRevisionMap {
  return {
    product: new Map<string, EntityRevisionState>(),
    capability: new Map<string, EntityRevisionState>(),
    feature: new Map<string, EntityRevisionState>(),
    requirement: new Map<string, EntityRevisionState>(),
    acceptance_criterion: new Map<string, EntityRevisionState>(),
    test: new Map<string, EntityRevisionState>(),
    work_package: new Map<string, EntityRevisionState>(),
    deliverable: new Map<string, EntityRevisionState>(),
  };
}

function touchEntity(
  revisions: EntityRevisionMap,
  entityType: EntityType,
  entityId: string,
  eventId: string,
): void {
  const current = revisions[entityType].get(entityId);
  revisions[entityType].set(entityId, {
    entityType,
    entityId,
    revision: (current?.revision ?? 0) + 1,
    lastEventId: eventId,
    eventIds: [...(current?.eventIds ?? []), eventId],
  });
}

function assertNever(value: never): never {
  throw new Error(`Unexpected event type during replay: ${JSON.stringify(value)}`);
}
