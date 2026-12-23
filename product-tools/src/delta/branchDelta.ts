// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { compareLoadedEvents, validateEvents, validateLoadedEvents } from "../validation/validateEvents.js";
import { replayEvents } from "../projection/replay.js";
import type { ProductModelState } from "../projection/types.js";
import type { LoadedEvent } from "../validation/types.js";
import { workPackageChanges, type WorkPackageChange } from "./workPackageDelta.js";
import { getCurrentBranchName, loadGitBranchEvents } from "./gitEvents.js";
import type {
  BranchDeltaCapabilityContext,
  BranchDeltaChangeCategory,
  BranchDeltaChangedEntities,
  BranchDeltaContext,
  BranchDeltaEntityRefs,
  BranchDeltaFeatureContext,
  BranchDeltaImpactedEntities,
  BranchDeltaNewValues,
  BranchDeltaOptions,
  BranchDeltaReport,
  BranchDeltaSummary,
} from "./types.js";

export async function branchDelta(options: BranchDeltaOptions): Promise<BranchDeltaReport> {
  const cwd = options.cwd ?? process.cwd();
  const eventsRoot = path.resolve(cwd, options.eventsRoot ?? "product-events");
  const currentValidation = await validateEvents(eventsRoot);
  if (currentValidation.errors.length > 0) {
    const details = currentValidation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Current branch events are invalid:\n${details}`);
  }

  const baseLoadedEvents = await loadGitBranchEvents(options.baseBranch, eventsRoot, cwd);
  const baseValidation = await validateLoadedEvents(baseLoadedEvents, `${options.baseBranch}:${eventsRoot}`);
  if (baseValidation.errors.length > 0) {
    const details = baseValidation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Base branch events are invalid:\n${details}`);
  }

  const currentState = replayEvents(currentValidation.events);
  const { branchOnlyEvents, changedEntities, contextualChanges } = productChanges(baseValidation.events, currentValidation.events, currentState);
  const impactedEntities = buildImpactedEntities(changedEntities, currentState);
  const summary = summarizeChangedEntities(changedEntities);
  const changeCategories = inferChangeCategories(branchOnlyEvents, changedEntities);

  return {
    base_branch: options.baseBranch,
    current_branch: await getCurrentBranchName(cwd),
    product_id: currentState.product.id,
    events_root: path.relative(cwd, eventsRoot).replaceAll("\\", "/") || "product-events",
    base_event_count: baseValidation.events.length,
    current_event_count: currentValidation.events.length,
    branch_only_event_count: branchOnlyEvents.length,
    summary,
    change_categories: changeCategories,
    branch_only_events: branchOnlyEvents.map(({ path: filePath, event }) => ({
      event_id: event.id,
      event_type: event.type,
      file_path: path.relative(cwd, filePath).replaceAll("\\", "/"),
      occurred_at: event.occurred_at,
      entity_refs: entityRefsForEvent(event),
    })),
    changed_entities: changedEntities,
    impacted_entities: impactedEntities,
    contextual_changes: contextualChanges,
  };
}

/** The product change from one set of events to another. */
export type ProductChanges = {
  /** The events in the current set and not in the base set, in the order they are replayed. */
  branchOnlyEvents: LoadedEvent[];
  changedEntities: BranchDeltaChangedEntities;
  /** Each changed entity under its parents, as they are in the current set. */
  contextualChanges: BranchDeltaContext;
  /** What the events did to work packages and deliverables, which are outside the product tree. */
  workPackageChanges: WorkPackageChange[];
  /** The state the base events replay to, or null when there were none. */
  baseState: ProductModelState | null;
};

/**
 * Works out what the events in `currentEvents` and not in `baseEvents` change:
 * which entities they add, change, move, deprecate or give a new status, and
 * each of those under its parents. Events are matched by id, whatever their
 * recorded times. Pass the current state when it has already been replayed.
 */
export function productChanges(
  baseEvents: LoadedEvent[],
  currentEvents: LoadedEvent[],
  currentState: ProductModelState = replayEvents(currentEvents),
): ProductChanges {
  const baseEventIds = new Set(baseEvents.map(({ event }) => event.id));
  const branchOnlyEvents = currentEvents.filter(({ event }) => !baseEventIds.has(event.id)).sort(compareLoadedEvents);
  const replayed = baseEvents.length === 0 ? null : replayEvents(baseEvents);
  const baseState = replayed ?? EMPTY_STATE;
  const changedEntities = buildChangedEntities(branchOnlyEvents, baseState);
  return {
    branchOnlyEvents,
    changedEntities,
    contextualChanges: buildContextualChanges(changedEntities, currentState),
    workPackageChanges: workPackageChanges(branchOnlyEvents, baseState, currentState),
    baseState: replayed,
  };
}

/** Where entities were before any event, for a base with no events yet. */
const EMPTY_STATE: Pick<ProductModelState, "features" | "requirements" | "acceptanceCriteria" | "tests" | "workPackages" | "deliverables"> = {
  features: new Map(),
  requirements: new Map(),
  acceptanceCriteria: new Map(),
  tests: new Map(),
  workPackages: new Map(),
  deliverables: new Map(),
};

function buildChangedEntities(
  branchOnlyEvents: Awaited<ReturnType<typeof validateEvents>>["events"],
  baseState: Pick<ProductModelState, "features" | "requirements" | "acceptanceCriteria" | "tests">,
): BranchDeltaChangedEntities {
  const changedEntities: BranchDeltaChangedEntities = {
    product: {
      changed: [],
    },
    capabilities: {
      added: [],
      changed: [],
      status_changed: [],
    },
    features: {
      added: [],
      changed: [],
      moved: [],
      deprecated: [],
      status_changed: [],
    },
    requirements: {
      added: [],
      changed: [],
      moved: [],
      deprecated: [],
    },
    acceptance_criteria: {
      added: [],
      changed: [],
      moved: [],
      deprecated: [],
    },
    tests: {
      added: [],
      changed: [],
      moved: [],
      deprecated: [],
    },
  };

  const currentFeatureCapabilities = new Map(
    [...baseState.features.values()].map((feature) => [feature.id, feature.capabilityId]),
  );

  const currentRequirementFeatures = new Map(
    [...baseState.requirements.values()].map((requirement) => [requirement.id, requirement.featureId]),
  );

  const currentAcceptanceCriterionRequirements = new Map(
    [...baseState.acceptanceCriteria.values()].map((acceptanceCriterion) => [acceptanceCriterion.id, acceptanceCriterion.requirementId]),
  );

  const currentTestAcceptanceCriteria = new Map(
    [...baseState.tests.values()].map((test) => [test.id, test.acceptanceCriterionId]),
  );

  for (const { event } of branchOnlyEvents) {
    switch (event.type) {
      case "ProductCreated":
        break;
      case "CapabilityAdded":
        changedEntities.capabilities.added.push({ capability_id: event.payload.capability_id });
        break;
      case "FeatureAdded":
        changedEntities.features.added.push({ feature_id: event.payload.feature_id });
        currentFeatureCapabilities.set(event.payload.feature_id, event.payload.capability_id);
        break;
      case "RequirementAdded":
        changedEntities.requirements.added.push({ requirement_id: event.payload.requirement_id });
        currentRequirementFeatures.set(event.payload.requirement_id, event.payload.feature_id);
        break;
      case "RequirementMovedToFeature":
        changedEntities.requirements.moved.push({
          requirement_id: event.payload.requirement_id,
          from_feature_id: currentRequirementFeatures.get(event.payload.requirement_id) ?? null,
          to_feature_id: event.payload.feature_id,
        });
        currentRequirementFeatures.set(event.payload.requirement_id, event.payload.feature_id);
        break;
      case "AcceptanceCriterionAdded":
        changedEntities.acceptance_criteria.added.push({ acceptance_criterion_id: event.payload.acceptance_criterion_id });
        currentAcceptanceCriterionRequirements.set(event.payload.acceptance_criterion_id, event.payload.requirement_id);
        break;
      case "AcceptanceCriterionMovedToRequirement":
        changedEntities.acceptance_criteria.moved.push({
          acceptance_criterion_id: event.payload.acceptance_criterion_id,
          from_requirement_id: currentAcceptanceCriterionRequirements.get(event.payload.acceptance_criterion_id) ?? null,
          to_requirement_id: event.payload.requirement_id,
        });
        currentAcceptanceCriterionRequirements.set(event.payload.acceptance_criterion_id, event.payload.requirement_id);
        break;
      case "TestMovedToAcceptanceCriterion":
        changedEntities.tests.moved.push({
          test_id: event.payload.test_id,
          from_acceptance_criterion_id: currentTestAcceptanceCriteria.get(event.payload.test_id) ?? null,
          to_acceptance_criterion_id: event.payload.acceptance_criterion_id,
        });
        currentTestAcceptanceCriteria.set(event.payload.test_id, event.payload.acceptance_criterion_id);
        break;
      case "FeatureChanged":
        changedEntities.features.changed.push({ feature_id: event.payload.feature_id, ...newValues(event.payload) });
        break;
      case "ProductChanged":
        changedEntities.product.changed.push({ product_id: event.payload.product_id, ...newValues(event.payload) });
        break;
      case "CapabilityChanged":
        changedEntities.capabilities.changed.push({ capability_id: event.payload.capability_id, ...newValues(event.payload) });
        break;
      case "RequirementChanged":
        changedEntities.requirements.changed.push({ requirement_id: event.payload.requirement_id });
        break;
      case "AcceptanceCriterionChanged":
        changedEntities.acceptance_criteria.changed.push({ acceptance_criterion_id: event.payload.acceptance_criterion_id });
        break;
      case "FeatureMovedToCapability": {
        const fromCapabilityId = currentFeatureCapabilities.get(event.payload.feature_id) ?? null;
        changedEntities.features.moved.push({
          feature_id: event.payload.feature_id,
          from_capability_id: fromCapabilityId,
          to_capability_id: event.payload.capability_id,
        });
        currentFeatureCapabilities.set(event.payload.feature_id, event.payload.capability_id);
        break;
      }
      case "FeatureDeprecated":
        changedEntities.features.deprecated.push({
          feature_id: event.payload.feature_id,
          reason: event.payload.reason,
        });
        break;
      case "FeatureStatusChanged":
        changedEntities.features.status_changed.push({
          feature_id: event.payload.feature_id,
          status: event.payload.status,
        });
        break;
      case "CapabilityStatusChanged":
        changedEntities.capabilities.status_changed.push({
          capability_id: event.payload.capability_id,
          status: event.payload.status,
        });
        break;
      case "TestCreated":
        changedEntities.tests.added.push({ test_id: event.payload.test_id });
        currentTestAcceptanceCriteria.set(event.payload.test_id, event.payload.acceptance_criterion_id);
        break;
      case "TestChanged":
        changedEntities.tests.changed.push({ test_id: event.payload.test_id });
        break;
      case "RequirementDeprecated":
        changedEntities.requirements.deprecated.push({ requirement_id: event.payload.requirement_id, reason: event.payload.reason });
        break;
      case "AcceptanceCriterionDeprecated":
        changedEntities.acceptance_criteria.deprecated.push({
          acceptance_criterion_id: event.payload.acceptance_criterion_id,
          reason: event.payload.reason,
        });
        break;
      case "TestDeprecated":
        changedEntities.tests.deprecated.push({ test_id: event.payload.test_id, reason: event.payload.reason });
        break;
      case "WorkPackageAdded":
      case "WorkPackageChanged":
      case "WorkPackageDependencyAdded":
      case "WorkPackageDependencyRemoved":
      case "WorkPackageContextAdded":
      case "WorkPackageContextRemoved":
      case "DeliverableAdded":
      case "DeliverableChanged":
      case "DeliverableMovedToWorkPackage":
      case "DeliverableCriterionAdded":
      case "DeliverableCriterionRemoved":
      case "DeliverableCriterionMoved":
      case "DeliverableCriterionUpdated":
      case "DeliverableStatusChanged":
      case "WorkPackageDelivered":
      case "DeliverableDeprecated":
        // Work packages plan the delivery of product changes; they change no product entity.
        break;
      default:
        assertNever(event);
    }
  }

  const addedCapabilityIds = new Set(changedEntities.capabilities.added.map((item) => item.capability_id));
  changedEntities.capabilities.status_changed = changedEntities.capabilities.status_changed.filter(
    (item) => !addedCapabilityIds.has(item.capability_id),
  );
  changedEntities.capabilities.changed = changedEntities.capabilities.changed.filter(
    (item) => !addedCapabilityIds.has(item.capability_id),
  );

  const addedFeatureIds = new Set(changedEntities.features.added.map((item) => item.feature_id));
  changedEntities.features.changed = changedEntities.features.changed.filter(
    (item) => !addedFeatureIds.has(item.feature_id),
  );
  changedEntities.features.moved = changedEntities.features.moved.filter(
    (item) => !addedFeatureIds.has(item.feature_id),
  );
  changedEntities.features.deprecated = changedEntities.features.deprecated.filter(
    (item) => !addedFeatureIds.has(item.feature_id),
  );
  changedEntities.features.status_changed = changedEntities.features.status_changed.filter(
    (item) => !addedFeatureIds.has(item.feature_id),
  );

  const addedRequirementIds = new Set(changedEntities.requirements.added.map((item) => item.requirement_id));
  // A requirement added on this branch is reported where it ends up, not as a move.
  changedEntities.requirements.moved = changedEntities.requirements.moved.filter(
    (item) => !addedRequirementIds.has(item.requirement_id),
  );
  changedEntities.requirements.changed = changedEntities.requirements.changed.filter(
    (item) => !addedRequirementIds.has(item.requirement_id),
  );

  const addedAcceptanceCriterionIds = new Set(
    changedEntities.acceptance_criteria.added.map((item) => item.acceptance_criterion_id),
  );
  changedEntities.acceptance_criteria.changed = changedEntities.acceptance_criteria.changed.filter(
    (item) => !addedAcceptanceCriterionIds.has(item.acceptance_criterion_id),
  );
  // Like requirements, an acceptance criterion or test added on this branch is reported where it ends up, not as a move.
  changedEntities.acceptance_criteria.moved = changedEntities.acceptance_criteria.moved.filter(
    (item) => !addedAcceptanceCriterionIds.has(item.acceptance_criterion_id),
  );

  const addedTestIds = new Set(changedEntities.tests.added.map((item) => item.test_id));
  changedEntities.tests.changed = changedEntities.tests.changed.filter((item) => !addedTestIds.has(item.test_id));
  changedEntities.tests.moved = changedEntities.tests.moved.filter((item) => !addedTestIds.has(item.test_id));

  return changedEntities;
}

function buildImpactedEntities(
  changedEntities: BranchDeltaChangedEntities,
  state: ReturnType<typeof replayEvents>,
): BranchDeltaImpactedEntities {
  const capabilityIds = new Set<string>();
  const featureIds = new Set<string>();
  const requirementIds = new Set<string>();
  const acceptanceCriterionIds = new Set<string>();
  const testIds = new Set<string>();

  const addCapabilityImpact = (capabilityId: string): void => {
    if (capabilityIds.has(capabilityId)) {
      return;
    }
    capabilityIds.add(capabilityId);

    const capability = state.capabilities.get(capabilityId);
    if (!capability) {
      return;
    }

    for (const featureId of capability.featureIds) {
      addFeatureImpact(featureId);
    }
  };

  const addFeatureImpact = (featureId: string): void => {
    if (featureIds.has(featureId)) {
      return;
    }
    featureIds.add(featureId);

    const feature = state.features.get(featureId);
    if (!feature) {
      return;
    }

    capabilityIds.add(feature.capabilityId);
    for (const requirementId of feature.requirementIds) {
      addRequirementImpact(requirementId);
    }
  };

  const addRequirementImpact = (requirementId: string): void => {
    if (requirementIds.has(requirementId)) {
      return;
    }
    requirementIds.add(requirementId);

    const requirement = state.requirements.get(requirementId);
    if (!requirement) {
      return;
    }

    addFeatureImpact(requirement.featureId);
    for (const acceptanceCriterionId of requirement.acceptanceCriterionIds) {
      addAcceptanceCriterionImpact(acceptanceCriterionId);
    }
  };

  const addAcceptanceCriterionImpact = (acceptanceCriterionId: string): void => {
    if (acceptanceCriterionIds.has(acceptanceCriterionId)) {
      return;
    }
    acceptanceCriterionIds.add(acceptanceCriterionId);

    const acceptanceCriterion = state.acceptanceCriteria.get(acceptanceCriterionId);
    if (!acceptanceCriterion) {
      return;
    }

    addRequirementImpact(acceptanceCriterion.requirementId);
    for (const test of state.tests.values()) {
      if (test.acceptanceCriterionId === acceptanceCriterionId) {
        testIds.add(test.id);
      }
    }
  };

  const addTestImpact = (testId: string): void => {
    if (testIds.has(testId)) {
      return;
    }
    testIds.add(testId);

    const test = state.tests.get(testId);
    if (!test) {
      return;
    }

    addAcceptanceCriterionImpact(test.acceptanceCriterionId);
  };

  for (const capability of changedEntities.capabilities.added) {
    addCapabilityImpact(capability.capability_id);
  }
  for (const capability of changedEntities.capabilities.changed) {
    addCapabilityImpact(capability.capability_id);
  }
  for (const capability of changedEntities.capabilities.status_changed) {
    addCapabilityImpact(capability.capability_id);
  }

  for (const feature of changedEntities.features.added) {
    addFeatureImpact(feature.feature_id);
  }
  for (const feature of changedEntities.features.changed) {
    addFeatureImpact(feature.feature_id);
  }
  for (const feature of changedEntities.features.moved) {
    addFeatureImpact(feature.feature_id);
    if (feature.from_capability_id) {
      capabilityIds.add(feature.from_capability_id);
    }
    capabilityIds.add(feature.to_capability_id);
  }
  for (const feature of changedEntities.features.deprecated) {
    addFeatureImpact(feature.feature_id);
  }
  for (const feature of changedEntities.features.status_changed) {
    addFeatureImpact(feature.feature_id);
  }

  for (const requirement of changedEntities.requirements.added) {
    addRequirementImpact(requirement.requirement_id);
  }
  for (const requirement of changedEntities.requirements.changed) {
    addRequirementImpact(requirement.requirement_id);
  }
  for (const requirement of changedEntities.requirements.moved) {
    addRequirementImpact(requirement.requirement_id);
    if (requirement.from_feature_id) {
      addFeatureImpact(requirement.from_feature_id);
    }
    addFeatureImpact(requirement.to_feature_id);
  }

  for (const acceptanceCriterion of changedEntities.acceptance_criteria.added) {
    addAcceptanceCriterionImpact(acceptanceCriterion.acceptance_criterion_id);
  }
  for (const acceptanceCriterion of changedEntities.acceptance_criteria.changed) {
    addAcceptanceCriterionImpact(acceptanceCriterion.acceptance_criterion_id);
  }
  for (const acceptanceCriterion of changedEntities.acceptance_criteria.moved) {
    addAcceptanceCriterionImpact(acceptanceCriterion.acceptance_criterion_id);
    if (acceptanceCriterion.from_requirement_id) {
      addRequirementImpact(acceptanceCriterion.from_requirement_id);
    }
    addRequirementImpact(acceptanceCriterion.to_requirement_id);
  }
  for (const acceptanceCriterion of changedEntities.acceptance_criteria.deprecated) {
    addAcceptanceCriterionImpact(acceptanceCriterion.acceptance_criterion_id);
  }
  for (const requirement of changedEntities.requirements.deprecated) {
    addRequirementImpact(requirement.requirement_id);
  }

  for (const test of changedEntities.tests.added) {
    addTestImpact(test.test_id);
  }
  for (const test of changedEntities.tests.changed) {
    addTestImpact(test.test_id);
  }
  for (const test of changedEntities.tests.moved) {
    addTestImpact(test.test_id);
    if (test.from_acceptance_criterion_id) {
      addAcceptanceCriterionImpact(test.from_acceptance_criterion_id);
    }
    addAcceptanceCriterionImpact(test.to_acceptance_criterion_id);
  }
  for (const test of changedEntities.tests.deprecated) {
    addTestImpact(test.test_id);
  }

  return {
    capability_ids: [...capabilityIds].sort(),
    feature_ids: [...featureIds].sort(),
    requirement_ids: [...requirementIds].sort(),
    acceptance_criterion_ids: [...acceptanceCriterionIds].sort(),
    test_ids: [...testIds].sort(),
  };
}

function buildContextualChanges(
  changedEntities: BranchDeltaChangedEntities,
  state: ReturnType<typeof replayEvents>,
): BranchDeltaContext {
  const changedCapabilityIds = new Set([
    ...changedEntities.capabilities.added.map((item) => item.capability_id),
    ...changedEntities.capabilities.changed.map((item) => item.capability_id),
    ...changedEntities.capabilities.status_changed.map((item) => item.capability_id),
  ]);
  const changedFeatureIds = new Set([
    ...changedEntities.features.added.map((item) => item.feature_id),
    ...changedEntities.features.changed.map((item) => item.feature_id),
    ...changedEntities.features.moved.map((item) => item.feature_id),
    ...changedEntities.features.deprecated.map((item) => item.feature_id),
    ...changedEntities.features.status_changed.map((item) => item.feature_id),
    ...changedEntities.requirements.moved.flatMap((item) => (item.from_feature_id ? [item.from_feature_id] : [])),
  ]);
  const changedRequirementIds = new Set([
    ...changedEntities.requirements.added.map((item) => item.requirement_id),
    ...changedEntities.requirements.changed.map((item) => item.requirement_id),
    ...changedEntities.requirements.moved.map((item) => item.requirement_id),
    ...changedEntities.requirements.deprecated.map((item) => item.requirement_id),
    ...changedEntities.acceptance_criteria.moved.flatMap((item) => (item.from_requirement_id ? [item.from_requirement_id] : [])),
  ]);
  const changedAcceptanceCriterionIds = new Set([
    ...changedEntities.acceptance_criteria.added.map((item) => item.acceptance_criterion_id),
    ...changedEntities.acceptance_criteria.changed.map((item) => item.acceptance_criterion_id),
    ...changedEntities.acceptance_criteria.moved.map((item) => item.acceptance_criterion_id),
    ...changedEntities.acceptance_criteria.deprecated.map((item) => item.acceptance_criterion_id),
    ...changedEntities.tests.moved.flatMap((item) => (item.from_acceptance_criterion_id ? [item.from_acceptance_criterion_id] : [])),
  ]);
  const changedTestIds = new Set([
    ...changedEntities.tests.added.map((item) => item.test_id),
    ...changedEntities.tests.changed.map((item) => item.test_id),
    ...changedEntities.tests.moved.map((item) => item.test_id),
    ...changedEntities.tests.deprecated.map((item) => item.test_id),
  ]);

  const featureMoveById = new Map(changedEntities.features.moved.map((item) => [item.feature_id, item]));
  const requirementMoveById = new Map(changedEntities.requirements.moved.map((item) => [item.requirement_id, item]));
  const featureDeprecationById = new Map(changedEntities.features.deprecated.map((item) => [item.feature_id, item]));
  const featureStatusById = new Map(changedEntities.features.status_changed.map((item) => [item.feature_id, item]));
  const capabilityStatusById = new Map(changedEntities.capabilities.status_changed.map((item) => [item.capability_id, item]));

  const capabilitiesById = new Map<string, BranchDeltaCapabilityContext>();
  const featuresById = new Map<string, BranchDeltaFeatureContext>();

  const ensureCapability = (capabilityId: string): BranchDeltaCapabilityContext => {
    const existing = capabilitiesById.get(capabilityId);
    if (existing) {
      return existing;
    }

    const capability = state.capabilities.get(capabilityId);
    if (!capability) {
      throw new Error(`Missing capability '${capabilityId}' while building branch delta context`);
    }

    const notes: string[] = [];
    if (changedEntities.capabilities.added.some((item) => item.capability_id === capabilityId)) {
      notes.push("added");
    }
    notes.push(...newValueNotes(changedEntities.capabilities.changed.filter((item) => item.capability_id === capabilityId)));
    const capabilityStatus = capabilityStatusById.get(capabilityId);
    if (capabilityStatus) {
      notes.push(`status -> ${capabilityStatus.status}`);
    }

    const next: BranchDeltaCapabilityContext = {
      capability_id: capability.id,
      capability_name: capability.name,
      description: capability.description,
      change_notes: notes,
      features: [],
    };
    capabilitiesById.set(capabilityId, next);
    return next;
  };

  const ensureFeature = (featureId: string): BranchDeltaFeatureContext => {
    const existing = featuresById.get(featureId);
    if (existing) {
      return existing;
    }

    const feature = state.features.get(featureId);
    if (!feature) {
      throw new Error(`Missing feature '${featureId}' while building branch delta context`);
    }

    const capabilityContext = ensureCapability(feature.capabilityId);
    const notes: string[] = [];
    if (changedEntities.features.added.some((item) => item.feature_id === featureId)) {
      notes.push("added");
    }
    notes.push(...newValueNotes(changedEntities.features.changed.filter((item) => item.feature_id === featureId)));
    const move = featureMoveById.get(featureId);
    if (move) {
      notes.push(`moved from ${move.from_capability_id ?? "unknown"} to ${move.to_capability_id}`);
    }
    for (const requirementMove of changedEntities.requirements.moved.filter((item) => item.from_feature_id === featureId)) {
      notes.push(`requirement ${requirementMove.requirement_id} moved to ${requirementMove.to_feature_id}`);
    }
    const deprecation = featureDeprecationById.get(featureId);
    if (deprecation) {
      notes.push(`deprecated: ${deprecation.reason}`);
    }
    const status = featureStatusById.get(featureId);
    if (status) {
      notes.push(`status -> ${status.status}`);
    }

    const next: BranchDeltaFeatureContext = {
      feature_id: feature.id,
      feature_name: feature.name,
      description: feature.description,
      change_notes: notes,
      requirements: [],
    };
    capabilityContext.features.push(next);
    featuresById.set(featureId, next);
    return next;
  };

  const ensureRequirement = (requirementId: string) => {
    const requirement = state.requirements.get(requirementId);
    if (!requirement) {
      throw new Error(`Missing requirement '${requirementId}' while building branch delta context`);
    }

    const featureContext = ensureFeature(requirement.featureId);
    let existing = featureContext.requirements.find((item) => item.requirement_id === requirementId);
    if (existing) {
      return existing;
    }

    const notes: string[] = [];
    if (changedEntities.requirements.added.some((item) => item.requirement_id === requirementId)) {
      notes.push("added");
    }
    if (changedEntities.requirements.changed.some((item) => item.requirement_id === requirementId)) {
      notes.push("changed");
    }
    const requirementMove = requirementMoveById.get(requirementId);
    if (requirementMove) {
      notes.push(`moved from ${requirementMove.from_feature_id ?? "unknown"} to ${requirementMove.to_feature_id}`);
    }
    for (const move of changedEntities.acceptance_criteria.moved.filter((item) => item.from_requirement_id === requirementId)) {
      notes.push(`acceptance criterion ${move.acceptance_criterion_id} moved to ${move.to_requirement_id}`);
    }
    const requirementDeprecation = changedEntities.requirements.deprecated.find((item) => item.requirement_id === requirementId);
    if (requirementDeprecation) {
      notes.push(`deprecated: ${requirementDeprecation.reason}`);
    }

    existing = {
      requirement_id: requirement.id,
      description: requirement.description,
      change_notes: notes,
      acceptance_criteria: [],
    };
    featureContext.requirements.push(existing);
    return existing;
  };

  const ensureAcceptanceCriterion = (acceptanceCriterionId: string) => {
    const acceptanceCriterion = state.acceptanceCriteria.get(acceptanceCriterionId);
    if (!acceptanceCriterion) {
      throw new Error(`Missing acceptance criterion '${acceptanceCriterionId}' while building branch delta context`);
    }

    const requirementContext = ensureRequirement(acceptanceCriterion.requirementId);
    let existing = requirementContext.acceptance_criteria.find((item) => item.acceptance_criterion_id === acceptanceCriterionId);
    if (existing) {
      return existing;
    }

    const notes: string[] = [];
    if (changedEntities.acceptance_criteria.added.some((item) => item.acceptance_criterion_id === acceptanceCriterionId)) {
      notes.push("added");
    }
    if (changedEntities.acceptance_criteria.changed.some((item) => item.acceptance_criterion_id === acceptanceCriterionId)) {
      notes.push("changed");
    }
    const acceptanceCriterionMove = changedEntities.acceptance_criteria.moved.find((item) => item.acceptance_criterion_id === acceptanceCriterionId);
    if (acceptanceCriterionMove) {
      notes.push(`moved from ${acceptanceCriterionMove.from_requirement_id ?? "unknown"} to ${acceptanceCriterionMove.to_requirement_id}`);
    }
    for (const move of changedEntities.tests.moved.filter((item) => item.from_acceptance_criterion_id === acceptanceCriterionId)) {
      notes.push(`test ${move.test_id} moved to ${move.to_acceptance_criterion_id}`);
    }
    const acceptanceCriterionDeprecation = changedEntities.acceptance_criteria.deprecated.find(
      (item) => item.acceptance_criterion_id === acceptanceCriterionId,
    );
    if (acceptanceCriterionDeprecation) {
      notes.push(`deprecated: ${acceptanceCriterionDeprecation.reason}`);
    }

    existing = {
      acceptance_criterion_id: acceptanceCriterion.id,
      text: acceptanceCriterion.text,
      change_notes: notes,
      tests: [],
    };
    requirementContext.acceptance_criteria.push(existing);
    return existing;
  };

  const addTestToContext = (testId: string): void => {
    const test = state.tests.get(testId);
    if (!test) {
      throw new Error(`Missing test '${testId}' while building branch delta context`);
    }

    const acceptanceCriterionContext = ensureAcceptanceCriterion(test.acceptanceCriterionId);
    if (!acceptanceCriterionContext.tests.some((item) => item.test_id === testId)) {
      const deprecation = changedEntities.tests.deprecated.find((item) => item.test_id === testId);
      const move = changedEntities.tests.moved.find((item) => item.test_id === testId);
      acceptanceCriterionContext.tests.push({
        test_id: test.id,
        ...(move ? { moved_from_acceptance_criterion_id: move.from_acceptance_criterion_id ?? "unknown" } : {}),
        ...(deprecation ? { deprecated_reason: deprecation.reason } : {}),
      });
    }
  };

  for (const capabilityId of changedCapabilityIds) {
    ensureCapability(capabilityId);
  }
  for (const featureId of changedFeatureIds) {
    ensureFeature(featureId);
  }
  for (const requirementId of changedRequirementIds) {
    ensureRequirement(requirementId);
  }
  for (const acceptanceCriterionId of changedAcceptanceCriterionIds) {
    ensureAcceptanceCriterion(acceptanceCriterionId);
  }
  for (const testId of changedTestIds) {
    addTestToContext(testId);
  }

  const capabilities = [...capabilitiesById.values()]
    .map((capability) => ({
      ...capability,
      features: [...capability.features]
        .map((feature) => ({
          ...feature,
          requirements: [...feature.requirements]
            .map((requirement) => ({
              ...requirement,
              acceptance_criteria: [...requirement.acceptance_criteria]
                .map((acceptanceCriterion) => ({
                  ...acceptanceCriterion,
                  tests: [...acceptanceCriterion.tests].sort((a, b) => a.test_id.localeCompare(b.test_id)),
                }))
                .sort((a, b) => a.acceptance_criterion_id.localeCompare(b.acceptance_criterion_id)),
            }))
            .sort((a, b) => a.requirement_id.localeCompare(b.requirement_id)),
        }))
        .sort((a, b) => a.feature_id.localeCompare(b.feature_id)),
    }))
    .sort((a, b) => a.capability_id.localeCompare(b.capability_id));

  const productNotes = newValueNotes(changedEntities.product.changed);
  const product = productNotes.length > 0 && state.product
    ? { product_id: state.product.id, product_name: state.product.name, description: state.product.description, change_notes: productNotes }
    : null;

  return { product, capabilities };
}

/** The name and description a change event gave, leaving out any it did not change. */
function newValues(payload: { name?: string; description?: string }): BranchDeltaNewValues {
  return {
    ...(payload.name !== undefined ? { name: payload.name } : {}),
    ...(payload.description !== undefined ? { description: payload.description } : {}),
  };
}

/** Change notes for a name or description change, for example: name changed to "New name". */
function newValueNotes(changes: BranchDeltaNewValues[]): string[] {
  if (changes.length === 0) {
    return [];
  }
  const name = [...changes].reverse().find((change) => change.name !== undefined)?.name;
  const descriptionChanged = changes.some((change) => change.description !== undefined);
  return [
    "changed",
    ...(name !== undefined ? [`name changed to "${name}"`] : []),
    ...(descriptionChanged ? ["description changed"] : []),
  ];
}

function summarizeChangedEntities(changedEntities: BranchDeltaChangedEntities): BranchDeltaSummary {
  return {
    product_changed: changedEntities.product.changed.length,
    capabilities_added: changedEntities.capabilities.added.length,
    capabilities_changed: changedEntities.capabilities.changed.length,
    capabilities_status_changed: changedEntities.capabilities.status_changed.length,
    features_added: changedEntities.features.added.length,
    features_changed: changedEntities.features.changed.length,
    features_moved: changedEntities.features.moved.length,
    features_deprecated: changedEntities.features.deprecated.length,
    features_status_changed: changedEntities.features.status_changed.length,
    requirements_added: changedEntities.requirements.added.length,
    requirements_changed: changedEntities.requirements.changed.length,
    requirements_moved: changedEntities.requirements.moved.length,
    requirements_deprecated: changedEntities.requirements.deprecated.length,
    acceptance_criteria_added: changedEntities.acceptance_criteria.added.length,
    acceptance_criteria_changed: changedEntities.acceptance_criteria.changed.length,
    acceptance_criteria_moved: changedEntities.acceptance_criteria.moved.length,
    acceptance_criteria_deprecated: changedEntities.acceptance_criteria.deprecated.length,
    tests_added: changedEntities.tests.added.length,
    tests_changed: changedEntities.tests.changed.length,
    tests_moved: changedEntities.tests.moved.length,
    tests_deprecated: changedEntities.tests.deprecated.length,
  };
}

function inferChangeCategories(
  branchOnlyEvents: Awaited<ReturnType<typeof validateEvents>>["events"],
  changedEntities: BranchDeltaChangedEntities,
): BranchDeltaChangeCategory[] {
  const categoryOrder: BranchDeltaChangeCategory[] = [
    "extend",
    "refine",
    "reshape",
    "deprecate",
    "verify",
    "readiness",
  ];
  const categories = new Set<BranchDeltaChangeCategory>();

  for (const { event } of branchOnlyEvents) {
    switch (event.type) {
      case "CapabilityAdded":
      case "FeatureAdded":
      case "RequirementAdded":
      case "AcceptanceCriterionAdded":
        categories.add("extend");
        break;
      case "ProductChanged":
      case "CapabilityChanged":
      case "FeatureChanged":
      case "RequirementChanged":
      case "AcceptanceCriterionChanged":
        break;
      case "FeatureMovedToCapability":
      case "RequirementMovedToFeature":
      case "AcceptanceCriterionMovedToRequirement":
      case "TestMovedToAcceptanceCriterion":
        break;
      case "FeatureDeprecated":
      case "RequirementDeprecated":
      case "AcceptanceCriterionDeprecated":
      case "TestDeprecated":
        break;
      case "TestCreated":
        categories.add("verify");
        break;
      case "TestChanged":
        break;
      case "FeatureStatusChanged":
      case "CapabilityStatusChanged":
        break;
      case "WorkPackageAdded":
      case "WorkPackageChanged":
      case "WorkPackageDependencyAdded":
      case "WorkPackageDependencyRemoved":
      case "WorkPackageContextAdded":
      case "WorkPackageContextRemoved":
      case "DeliverableAdded":
      case "DeliverableChanged":
      case "DeliverableMovedToWorkPackage":
      case "DeliverableCriterionAdded":
      case "DeliverableCriterionRemoved":
      case "DeliverableCriterionMoved":
      case "DeliverableCriterionUpdated":
      case "DeliverableStatusChanged":
      case "WorkPackageDelivered":
      case "DeliverableDeprecated":
        break;
      case "ProductCreated":
        categories.add("extend");
        break;
      default:
        assertNever(event);
    }
  }

  if (
    changedEntities.product.changed.length > 0
    || changedEntities.capabilities.changed.length > 0
    || changedEntities.features.changed.length > 0
    || changedEntities.requirements.changed.length > 0
    || changedEntities.acceptance_criteria.changed.length > 0
    || changedEntities.tests.changed.length > 0
  ) {
    categories.add("refine");
  }
  if (
    changedEntities.features.moved.length > 0
    || changedEntities.requirements.moved.length > 0
    || changedEntities.acceptance_criteria.moved.length > 0
    || changedEntities.tests.moved.length > 0
  ) {
    categories.add("reshape");
  }
  if (
    changedEntities.features.deprecated.length > 0
    || changedEntities.requirements.deprecated.length > 0
    || changedEntities.acceptance_criteria.deprecated.length > 0
    || changedEntities.tests.deprecated.length > 0
  ) {
    categories.add("deprecate");
  }
  if (
    changedEntities.features.status_changed.length > 0
    || changedEntities.capabilities.status_changed.length > 0
  ) {
    categories.add("readiness");
  }

  return categoryOrder.filter((category) => categories.has(category));
}

function entityRefsForEvent(event: Awaited<ReturnType<typeof validateEvents>>["events"][number]["event"]): BranchDeltaEntityRefs {
  switch (event.type) {
    case "ProductCreated":
    case "ProductChanged":
      return emptyEntityRefs();
    case "CapabilityAdded":
    case "CapabilityChanged":
    case "CapabilityStatusChanged":
      return {
        ...emptyEntityRefs(),
        capability_ids: [event.payload.capability_id],
      };
    case "FeatureAdded":
      return {
        ...emptyEntityRefs(),
        capability_ids: [event.payload.capability_id],
        feature_ids: [event.payload.feature_id],
      };
    case "RequirementAdded":
      return {
        ...emptyEntityRefs(),
        feature_ids: [event.payload.feature_id],
        requirement_ids: [event.payload.requirement_id],
      };
    case "AcceptanceCriterionAdded":
      return {
        ...emptyEntityRefs(),
        requirement_ids: [event.payload.requirement_id],
        acceptance_criterion_ids: [event.payload.acceptance_criterion_id],
      };
    case "FeatureChanged":
      return {
        ...emptyEntityRefs(),
        feature_ids: [event.payload.feature_id],
      };
    case "RequirementChanged":
    case "RequirementDeprecated":
      return {
        ...emptyEntityRefs(),
        requirement_ids: [event.payload.requirement_id],
      };
    case "AcceptanceCriterionChanged":
    case "AcceptanceCriterionDeprecated":
      return {
        ...emptyEntityRefs(),
        acceptance_criterion_ids: [event.payload.acceptance_criterion_id],
      };
    case "FeatureMovedToCapability":
      return {
        ...emptyEntityRefs(),
        capability_ids: [event.payload.capability_id],
        feature_ids: [event.payload.feature_id],
      };
    case "RequirementMovedToFeature":
      return {
        ...emptyEntityRefs(),
        feature_ids: [event.payload.feature_id],
        requirement_ids: [event.payload.requirement_id],
      };
    case "AcceptanceCriterionMovedToRequirement":
      return {
        ...emptyEntityRefs(),
        requirement_ids: [event.payload.requirement_id],
        acceptance_criterion_ids: [event.payload.acceptance_criterion_id],
      };
    case "TestMovedToAcceptanceCriterion":
      return {
        ...emptyEntityRefs(),
        acceptance_criterion_ids: [event.payload.acceptance_criterion_id],
        test_ids: [event.payload.test_id],
      };
    case "FeatureDeprecated":
    case "FeatureStatusChanged":
      return {
        ...emptyEntityRefs(),
        feature_ids: [event.payload.feature_id],
      };
    case "TestCreated":
      return {
        ...emptyEntityRefs(),
        acceptance_criterion_ids: [event.payload.acceptance_criterion_id],
        test_ids: [event.payload.test_id],
      };
    case "TestChanged":
    case "TestDeprecated":
      return {
        ...emptyEntityRefs(),
        test_ids: [event.payload.test_id],
      };
    case "WorkPackageAdded":
    case "WorkPackageChanged":
    case "WorkPackageDependencyAdded":
    case "WorkPackageDependencyRemoved":
    case "WorkPackageContextAdded":
    case "WorkPackageContextRemoved":
    case "DeliverableAdded":
    case "DeliverableChanged":
    case "DeliverableMovedToWorkPackage":
    case "DeliverableCriterionAdded":
    case "DeliverableCriterionRemoved":
    case "DeliverableCriterionMoved":
    case "DeliverableCriterionUpdated":
    case "DeliverableStatusChanged":
    case "WorkPackageDelivered":
    case "DeliverableDeprecated":
      return emptyEntityRefs();
    default:
      return assertNever(event);
  }
}

function emptyEntityRefs(): BranchDeltaEntityRefs {
  return {
    capability_ids: [],
    feature_ids: [],
    requirement_ids: [],
    acceptance_criterion_ids: [],
    test_ids: [],
  };
}

function assertNever(value: never): never {
  throw new Error(`Unexpected event type in branch delta: ${JSON.stringify(value)}`);
}
