// SPDX-License-Identifier: GPL-3.0-or-later
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { ZodError } from "zod";
import { CAPABILITY_STATUSES, FEATURE_STATUSES } from "../domain/status.js";
import { parseProductEvent, type EntityType, type ProductEvent } from "../schemas/events.js";
import { listFilesRecursive } from "../util/fs.js";
import type { LoadedEvent, ValidationError, ValidationResult } from "./types.js";
import { compareTimestamps } from "../util/eventTime.js";
import { dependencyLoop, describeLoop } from "../domain/workPackages.js";

export const DEFAULT_EVENTS_ROOT = path.resolve(process.cwd(), "product-events");

type EntityIdMaps = {
  product: Map<string, string>;
  capability: Map<string, string>;
  feature: Map<string, string>;
  requirement: Map<string, string>;
  acceptance_criterion: Map<string, string>;
  test: Map<string, string>;
  work_package: Map<string, string>;
  deliverable: Map<string, string>;
};

type EntityEventHistory = {
  [K in EntityType]: Map<string, string[]>;
};

/**
 * What was read from each event file, kept between validations so that files
 * whose size and timestamps have not changed are not read and parsed again.
 * The whole stream is still checked every time.
 */
export type EventFileCache = Map<string, { signature: string; result: LoadedEvent | { errors: ValidationError[] } }>;

export function createEventFileCache(): EventFileCache {
  return new Map();
}

export type ValidateEventsOptions = {
  /** Reuse what was read from unchanged files on an earlier call with the same cache. */
  cache?: EventFileCache;
  /** Called with the path of every event file actually read, for example to show that unchanged files are not. */
  onFileRead?: (filePath: string) => void;
};

export async function validateEvents(eventsRoot = DEFAULT_EVENTS_ROOT, options: ValidateEventsOptions = {}): Promise<ValidationResult> {
  const files = await listEventFiles(eventsRoot);
  const parsed: LoadedEvent[] = [];
  const errors: ValidationError[] = [];
  const { cache, onFileRead } = options;

  // Files are read in parallel; the results are used in file order.
  const results = await Promise.all(
    files.map(async (filePath) => {
      if (!cache) {
        onFileRead?.(filePath);
        return parseEventFile(filePath);
      }
      const info = await stat(filePath);
      const signature = `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
      const cached = cache.get(filePath);
      if (cached && cached.signature === signature) {
        return cached.result;
      }
      onFileRead?.(filePath);
      const result = await parseEventFile(filePath);
      cache.set(filePath, { signature, result });
      return result;
    }),
  );
  if (cache) {
    const present = new Set(files);
    for (const filePath of [...cache.keys()].filter((key) => !present.has(key))) {
      cache.delete(filePath);
    }
  }

  for (const fileErrors of results) {
    if ("errors" in fileErrors) {
      errors.push(...fileErrors.errors);
      continue;
    }

    parsed.push(fileErrors);
  }

  const validated = await validateLoadedEvents(parsed, eventsRoot);
  return {
    events: validated.events,
    errors: [...errors, ...validated.errors],
  };
}

export async function validateLoadedEvents(events: LoadedEvent[], eventsRoot: string): Promise<ValidationResult> {
  const sortedEvents = [...events].sort(compareLoadedEvents);
  const errors = await validateRepositoryRules(sortedEvents, eventsRoot);

  return {
    events: sortedEvents,
    errors,
  };
}

async function listEventFiles(eventsRoot: string): Promise<string[]> {
  try {
    const files = await listFilesRecursive(eventsRoot);
    return files.filter((file) => file.endsWith(".yaml") || file.endsWith(".yml"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read event directory '${eventsRoot}': ${message}`);
  }
}

async function parseEventFile(filePath: string): Promise<LoadedEvent | { errors: ValidationError[] }> {
  try {
    const content = await readFile(filePath, "utf8");
    const raw = YAML.parse(content);
    const event = parseProductEvent(raw);
    return { path: filePath, event };
  } catch (error) {
    if (error instanceof ZodError) {
      return {
        errors: error.issues.map((issue) => ({
          path: filePath,
          message: `${issue.path.join(".") || "root"}: ${issue.message}`,
        })),
      };
    }

    const message = error instanceof Error ? error.message : String(error);
    return {
      errors: [{
        path: filePath,
        message,
      }],
    };
  }
}

/**
 * Replay order for product events: occurred_at as a point in time, then event id.
 * Every place that validates, projects, compares or reconciles events uses this.
 */
export function compareLoadedEvents(a: LoadedEvent, b: LoadedEvent): number {
  const byTimestamp = compareTimestamps(a.event.occurred_at, b.event.occurred_at);
  if (byTimestamp !== 0) {
    return byTimestamp;
  }

  return compareEventIds(a.event.id, b.event.id);
}

const STANDARD_EVENT_ID = /^EVT-(\d{8})-(\d+)$/;

/**
 * Orders event ids of the form EVT-<yyyymmdd>-<sequence> by date and then by
 * sequence number compared numerically, so EVT-20260601-9999 comes before
 * EVT-20260601-10000. Other ids fall back to a plain code-point comparison.
 */
export function compareEventIds(a: string, b: string): number {
  const left = STANDARD_EVENT_ID.exec(a);
  const right = STANDARD_EVENT_ID.exec(b);
  if (left && right) {
    if (left[1] !== right[1]) {
      return left[1] < right[1] ? -1 : 1;
    }
    const bySequence = Math.sign(Number(left[2]) - Number(right[2]));
    if (bySequence !== 0) {
      return bySequence;
    }
  }

  return a < b ? -1 : a > b ? 1 : 0;
}

async function validateRepositoryRules(events: LoadedEvent[], eventsRoot: string): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];
  const eventIds = new Map<string, string>();
  const entityIds: EntityIdMaps = {
    product: new Map<string, string>(),
    capability: new Map<string, string>(),
    feature: new Map<string, string>(),
    requirement: new Map<string, string>(),
    acceptance_criterion: new Map<string, string>(),
    test: new Map<string, string>(),
    work_package: new Map<string, string>(),
    deliverable: new Map<string, string>(),
  };
  const eventHistory = createEntityEventHistory();
  const currentFeatureCapabilities = new Map<string, string>();
  const currentRequirementFeatures = new Map<string, string>();
  const currentAcceptanceCriterionRequirements = new Map<string, string>();
  const currentTestAcceptanceCriteria = new Map<string, string>();
  const testSignatures = new Set<string>();
  // For each work package, the ones it depends on and the ones it refers to for context.
  const workPackageDependencies = new Map<string, Set<string>>();
  const workPackageContext = new Map<string, Set<string>>();
  // Each deliverable's kind and work package, and the deliverable each acceptance criterion is in.
  const deliverables = new Map<string, { kind: string; workPackageId: string; status: string; deprecated?: boolean }>();
  // The unfinished deliverable each acceptance criterion is in: criteria in delivered work packages are released.
  const criterionDeliverables = new Map<string, string>();
  // Delivered work packages, which nothing may change, apart from links to them from others.
  const deliveredWorkPackages = new Set<string>();
  const lockedBy = (event: ProductEvent): string | undefined => {
    const ofDeliverable = (id: string) => deliverables.get(id)?.workPackageId;
    let ids: Array<string | undefined> = [];
    switch (event.type) {
      case "WorkPackageChanged":
      case "WorkPackageDependencyAdded":
      case "WorkPackageDependencyRemoved":
      case "WorkPackageContextAdded":
      case "WorkPackageContextRemoved":
      case "DeliverableAdded":
        ids = [event.payload.work_package_id];
        break;
      case "DeliverableMovedToWorkPackage":
        ids = [ofDeliverable(event.payload.deliverable_id), event.payload.work_package_id];
        break;
      case "DeliverableChanged":
      case "DeliverableStatusChanged":
      case "DeliverableDeprecated":
      case "DeliverableCriterionAdded":
      case "DeliverableCriterionRemoved":
      case "DeliverableCriterionUpdated":
        ids = [ofDeliverable(event.payload.deliverable_id)];
        break;
      case "DeliverableCriterionMoved":
        ids = [ofDeliverable(event.payload.from_deliverable_id), ofDeliverable(event.payload.to_deliverable_id)];
        break;
    }
    return ids.find((id): id is string => id !== undefined && deliveredWorkPackages.has(id));
  };
  // The deprecated deliverable an event would change, if any.
  const deprecatedBy = (event: ProductEvent): string | undefined => {
    switch (event.type) {
      case "DeliverableChanged":
      case "DeliverableStatusChanged":
      case "DeliverableMovedToWorkPackage":
      case "DeliverableCriterionAdded":
      case "DeliverableCriterionRemoved":
      case "DeliverableCriterionUpdated":
        return deliverables.get(event.payload.deliverable_id)?.deprecated ? event.payload.deliverable_id : undefined;
      case "DeliverableCriterionMoved":
        return [event.payload.from_deliverable_id, event.payload.to_deliverable_id].find((id) => deliverables.get(id)?.deprecated);
      default:
        return undefined;
    }
  };
  let productCreated: LoadedEvent | null = null;
  let productCount = 0;
  // Requirements, acceptance criteria and tests deprecated so far, as entity_type:id.
  const deprecated = new Set<string>();

  for (const loaded of events) {
    const duplicateEventPath = eventIds.get(loaded.event.id);
    if (duplicateEventPath) {
      errors.push({
        path: loaded.path,
        message: `Duplicate event id '${loaded.event.id}' also found in ${duplicateEventPath}`,
      });
    } else {
      eventIds.set(loaded.event.id, loaded.path);
    }

    validateConcurrencyPreconditions(loaded, entityIds, eventHistory, errors);
    const locked = lockedBy(loaded.event);
    if (locked) {
      errors.push({ path: loaded.path, message: `${loaded.event.type} changes work package '${locked}' or its deliverables, which are locked because it is delivered` });
    }
    const deprecatedDeliverable = deprecatedBy(loaded.event);
    if (deprecatedDeliverable) {
      errors.push({ path: loaded.path, message: `${loaded.event.type} changes deliverable '${deprecatedDeliverable}', which is deprecated` });
    }

    switch (loaded.event.type) {
      case "ProductCreated": {
        productCount += 1;
        if (!productCreated) {
          productCreated = loaded;
        }
        if (productCount > 1) {
          errors.push({
            path: loaded.path,
            message: "Exactly one ProductCreated event is allowed",
          });
        }
        recordUniqueEntity(entityIds.product, loaded.event.payload.product_id, loaded.path, "product", errors);
        recordEventImpact(eventHistory, "product", loaded.event.payload.product_id, loaded.event.id);
        break;
      }
      case "CapabilityAdded": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "CapabilityAdded requires ProductCreated to exist first",
          });
        }
        recordUniqueEntity(entityIds.capability, loaded.event.payload.capability_id, loaded.path, "capability", errors);
        recordEventImpact(eventHistory, "capability", loaded.event.payload.capability_id, loaded.event.id);
        break;
      }
      case "FeatureAdded": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "FeatureAdded requires ProductCreated to exist first",
          });
        }
        recordUniqueEntity(entityIds.feature, loaded.event.payload.feature_id, loaded.path, "feature", errors);
        if (!entityIds.capability.has(loaded.event.payload.capability_id)) {
          errors.push({
            path: loaded.path,
            message: `FeatureAdded references missing capability '${loaded.event.payload.capability_id}'`,
          });
        } else {
          currentFeatureCapabilities.set(loaded.event.payload.feature_id, loaded.event.payload.capability_id);
        }
        recordEventImpact(eventHistory, "feature", loaded.event.payload.feature_id, loaded.event.id);
        if (entityIds.capability.has(loaded.event.payload.capability_id)) {
          recordEventImpact(eventHistory, "capability", loaded.event.payload.capability_id, loaded.event.id);
        }
        break;
      }
      case "RequirementAdded": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "RequirementAdded requires ProductCreated to exist first",
          });
        }
        recordUniqueEntity(entityIds.requirement, loaded.event.payload.requirement_id, loaded.path, "requirement", errors);
        if (!entityIds.feature.has(loaded.event.payload.feature_id)) {
          errors.push({
            path: loaded.path,
            message: `RequirementAdded references missing feature '${loaded.event.payload.feature_id}'`,
          });
        } else {
          currentRequirementFeatures.set(loaded.event.payload.requirement_id, loaded.event.payload.feature_id);
        }
        recordEventImpact(eventHistory, "requirement", loaded.event.payload.requirement_id, loaded.event.id);
        if (entityIds.feature.has(loaded.event.payload.feature_id)) {
          recordEventImpact(eventHistory, "feature", loaded.event.payload.feature_id, loaded.event.id);
        }
        break;
      }
      case "AcceptanceCriterionAdded": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "AcceptanceCriterionAdded requires ProductCreated to exist first",
          });
        }
        recordUniqueEntity(
          entityIds.acceptance_criterion,
          loaded.event.payload.acceptance_criterion_id,
          loaded.path,
          "acceptance criterion",
          errors,
        );
        if (!entityIds.requirement.has(loaded.event.payload.requirement_id)) {
          errors.push({
            path: loaded.path,
            message: `AcceptanceCriterionAdded references missing requirement '${loaded.event.payload.requirement_id}'`,
          });
        } else {
          currentAcceptanceCriterionRequirements.set(loaded.event.payload.acceptance_criterion_id, loaded.event.payload.requirement_id);
        }
        recordEventImpact(eventHistory, "acceptance_criterion", loaded.event.payload.acceptance_criterion_id, loaded.event.id);
        if (entityIds.requirement.has(loaded.event.payload.requirement_id)) {
          recordEventImpact(eventHistory, "requirement", loaded.event.payload.requirement_id, loaded.event.id);
        }
        break;
      }
      case "FeatureChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "FeatureChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.feature.has(loaded.event.payload.feature_id)) {
          errors.push({
            path: loaded.path,
            message: `FeatureChanged references missing feature '${loaded.event.payload.feature_id}'`,
          });
        } else {
          recordEventImpact(eventHistory, "feature", loaded.event.payload.feature_id, loaded.event.id);
        }
        break;
      }
      case "RequirementChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "RequirementChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.requirement.has(loaded.event.payload.requirement_id)) {
          errors.push({
            path: loaded.path,
            message: `RequirementChanged references missing requirement '${loaded.event.payload.requirement_id}'`,
          });
        } else {
          recordEventImpact(eventHistory, "requirement", loaded.event.payload.requirement_id, loaded.event.id);
        }
        break;
      }
      case "AcceptanceCriterionChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "AcceptanceCriterionChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.acceptance_criterion.has(loaded.event.payload.acceptance_criterion_id)) {
          errors.push({
            path: loaded.path,
            message: `AcceptanceCriterionChanged references missing acceptance criterion '${loaded.event.payload.acceptance_criterion_id}'`,
          });
        } else {
          recordEventImpact(eventHistory, "acceptance_criterion", loaded.event.payload.acceptance_criterion_id, loaded.event.id);
        }
        break;
      }
      case "FeatureMovedToCapability": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "FeatureMovedToCapability requires ProductCreated to exist first",
          });
        }
        if (!entityIds.feature.has(loaded.event.payload.feature_id)) {
          errors.push({
            path: loaded.path,
            message: `FeatureMovedToCapability references missing feature '${loaded.event.payload.feature_id}'`,
          });
        }
        if (!entityIds.capability.has(loaded.event.payload.capability_id)) {
          errors.push({
            path: loaded.path,
            message: `FeatureMovedToCapability references missing capability '${loaded.event.payload.capability_id}'`,
          });
        }

        const currentCapabilityId = currentFeatureCapabilities.get(loaded.event.payload.feature_id);
        if (currentCapabilityId === loaded.event.payload.capability_id) {
          errors.push({
            path: loaded.path,
            message: `FeatureMovedToCapability would not change the capability for feature '${loaded.event.payload.feature_id}'`,
          });
        } else if (currentCapabilityId && entityIds.capability.has(loaded.event.payload.capability_id)) {
          currentFeatureCapabilities.set(loaded.event.payload.feature_id, loaded.event.payload.capability_id);
        }

        if (entityIds.feature.has(loaded.event.payload.feature_id)) {
          recordEventImpact(eventHistory, "feature", loaded.event.payload.feature_id, loaded.event.id);
        }
        if (currentCapabilityId && entityIds.capability.has(currentCapabilityId)) {
          recordEventImpact(eventHistory, "capability", currentCapabilityId, loaded.event.id);
        }
        if (entityIds.capability.has(loaded.event.payload.capability_id)) {
          recordEventImpact(eventHistory, "capability", loaded.event.payload.capability_id, loaded.event.id);
        }
        break;
      }
      case "RequirementMovedToFeature": {
        const { requirement_id: requirementId, feature_id: featureId } = loaded.event.payload;
        if (!productCreated) {
          errors.push({ path: loaded.path, message: "RequirementMovedToFeature requires ProductCreated to exist first" });
        }
        if (!entityIds.requirement.has(requirementId)) {
          errors.push({ path: loaded.path, message: `RequirementMovedToFeature references missing requirement '${requirementId}'` });
        }
        if (!entityIds.feature.has(featureId)) {
          errors.push({ path: loaded.path, message: `RequirementMovedToFeature references missing feature '${featureId}'` });
        }
        const currentFeatureId = currentRequirementFeatures.get(requirementId);
        if (currentFeatureId === featureId) {
          errors.push({ path: loaded.path, message: `RequirementMovedToFeature would not change the feature for requirement '${requirementId}'` });
        } else if (currentFeatureId && entityIds.feature.has(featureId)) {
          currentRequirementFeatures.set(requirementId, featureId);
        }
        if (entityIds.requirement.has(requirementId)) {
          recordEventImpact(eventHistory, "requirement", requirementId, loaded.event.id);
        }
        if (currentFeatureId && entityIds.feature.has(currentFeatureId)) {
          recordEventImpact(eventHistory, "feature", currentFeatureId, loaded.event.id);
        }
        if (entityIds.feature.has(featureId)) {
          recordEventImpact(eventHistory, "feature", featureId, loaded.event.id);
        }
        break;
      }
      case "AcceptanceCriterionMovedToRequirement": {
        const { acceptance_criterion_id: acceptanceCriterionId, requirement_id: requirementId } = loaded.event.payload;
        if (!productCreated) {
          errors.push({ path: loaded.path, message: "AcceptanceCriterionMovedToRequirement requires ProductCreated to exist first" });
        }
        if (!entityIds.acceptance_criterion.has(acceptanceCriterionId)) {
          errors.push({ path: loaded.path, message: `AcceptanceCriterionMovedToRequirement references missing acceptance criterion '${acceptanceCriterionId}'` });
        }
        if (!entityIds.requirement.has(requirementId)) {
          errors.push({ path: loaded.path, message: `AcceptanceCriterionMovedToRequirement references missing requirement '${requirementId}'` });
        }
        const currentRequirementId = currentAcceptanceCriterionRequirements.get(acceptanceCriterionId);
        if (currentRequirementId === requirementId) {
          errors.push({ path: loaded.path, message: `AcceptanceCriterionMovedToRequirement would not change the requirement for acceptance criterion '${acceptanceCriterionId}'` });
        } else if (currentRequirementId && entityIds.requirement.has(requirementId)) {
          currentAcceptanceCriterionRequirements.set(acceptanceCriterionId, requirementId);
        }
        if (entityIds.acceptance_criterion.has(acceptanceCriterionId)) {
          recordEventImpact(eventHistory, "acceptance_criterion", acceptanceCriterionId, loaded.event.id);
        }
        if (currentRequirementId && entityIds.requirement.has(currentRequirementId)) {
          recordEventImpact(eventHistory, "requirement", currentRequirementId, loaded.event.id);
        }
        if (entityIds.requirement.has(requirementId)) {
          recordEventImpact(eventHistory, "requirement", requirementId, loaded.event.id);
        }
        break;
      }
      case "TestMovedToAcceptanceCriterion": {
        const { test_id: testId, acceptance_criterion_id: acceptanceCriterionId } = loaded.event.payload;
        if (!productCreated) {
          errors.push({ path: loaded.path, message: "TestMovedToAcceptanceCriterion requires ProductCreated to exist first" });
        }
        if (!entityIds.test.has(testId)) {
          errors.push({ path: loaded.path, message: `TestMovedToAcceptanceCriterion references missing test '${testId}'` });
        }
        if (!entityIds.acceptance_criterion.has(acceptanceCriterionId)) {
          errors.push({ path: loaded.path, message: `TestMovedToAcceptanceCriterion references missing acceptance criterion '${acceptanceCriterionId}'` });
        }
        const currentAcceptanceCriterionId = currentTestAcceptanceCriteria.get(testId);
        if (currentAcceptanceCriterionId === acceptanceCriterionId) {
          errors.push({ path: loaded.path, message: `TestMovedToAcceptanceCriterion would not change the acceptance criterion for test '${testId}'` });
        } else if (currentAcceptanceCriterionId && entityIds.acceptance_criterion.has(acceptanceCriterionId)) {
          currentTestAcceptanceCriteria.set(testId, acceptanceCriterionId);
        }
        if (entityIds.test.has(testId)) {
          recordEventImpact(eventHistory, "test", testId, loaded.event.id);
        }
        if (currentAcceptanceCriterionId && entityIds.acceptance_criterion.has(currentAcceptanceCriterionId)) {
          recordEventImpact(eventHistory, "acceptance_criterion", currentAcceptanceCriterionId, loaded.event.id);
        }
        if (entityIds.acceptance_criterion.has(acceptanceCriterionId)) {
          recordEventImpact(eventHistory, "acceptance_criterion", acceptanceCriterionId, loaded.event.id);
        }
        break;
      }
      case "FeatureDeprecated": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "FeatureDeprecated requires ProductCreated to exist first",
          });
        }
        if (!entityIds.feature.has(loaded.event.payload.feature_id)) {
          errors.push({
            path: loaded.path,
            message: `FeatureDeprecated references missing feature '${loaded.event.payload.feature_id}'`,
          });
        } else {
          recordEventImpact(eventHistory, "feature", loaded.event.payload.feature_id, loaded.event.id);
        }
        break;
      }
      case "FeatureStatusChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "FeatureStatusChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.feature.has(loaded.event.payload.feature_id)) {
          errors.push({
            path: loaded.path,
            message: `FeatureStatusChanged references missing feature '${loaded.event.payload.feature_id}'`,
          });
        }
        if (!FEATURE_STATUSES.includes(loaded.event.payload.status)) {
          errors.push({
            path: loaded.path,
            message: `FeatureStatusChanged uses invalid status '${loaded.event.payload.status}'`,
          });
        }
        if (entityIds.feature.has(loaded.event.payload.feature_id)) {
          recordEventImpact(eventHistory, "feature", loaded.event.payload.feature_id, loaded.event.id);
        }
        break;
      }
      case "RequirementDeprecated": {
        if (!productCreated) {
          errors.push({ path: loaded.path, message: "RequirementDeprecated requires ProductCreated to exist first" });
        }
        const id = loaded.event.payload.requirement_id;
        if (!entityIds.requirement.has(id)) {
          errors.push({ path: loaded.path, message: `RequirementDeprecated references missing requirement '${id}'` });
        } else if (deprecated.has(`requirement:${id}`)) {
          errors.push({ path: loaded.path, message: `RequirementDeprecated deprecates requirement '${id}', which is already deprecated` });
        } else {
          deprecated.add(`requirement:${id}`);
          recordEventImpact(eventHistory, "requirement", id, loaded.event.id);
        }
        break;
      }
      case "AcceptanceCriterionDeprecated": {
        if (!productCreated) {
          errors.push({ path: loaded.path, message: "AcceptanceCriterionDeprecated requires ProductCreated to exist first" });
        }
        const id = loaded.event.payload.acceptance_criterion_id;
        if (!entityIds.acceptance_criterion.has(id)) {
          errors.push({ path: loaded.path, message: `AcceptanceCriterionDeprecated references missing acceptance criterion '${id}'` });
        } else if (deprecated.has(`acceptance_criterion:${id}`)) {
          errors.push({ path: loaded.path, message: `AcceptanceCriterionDeprecated deprecates acceptance criterion '${id}', which is already deprecated` });
        } else {
          deprecated.add(`acceptance_criterion:${id}`);
          recordEventImpact(eventHistory, "acceptance_criterion", id, loaded.event.id);
        }
        break;
      }
      case "TestDeprecated": {
        if (!productCreated) {
          errors.push({ path: loaded.path, message: "TestDeprecated requires ProductCreated to exist first" });
        }
        const id = loaded.event.payload.test_id;
        if (!entityIds.test.has(id)) {
          errors.push({ path: loaded.path, message: `TestDeprecated references missing test '${id}'` });
        } else if (deprecated.has(`test:${id}`)) {
          errors.push({ path: loaded.path, message: `TestDeprecated deprecates test '${id}', which is already deprecated` });
        } else {
          deprecated.add(`test:${id}`);
          recordEventImpact(eventHistory, "test", id, loaded.event.id);
        }
        break;
      }
      case "ProductChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "ProductChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.product.has(loaded.event.payload.product_id)) {
          errors.push({
            path: loaded.path,
            message: `ProductChanged references missing product '${loaded.event.payload.product_id}'`,
          });
        } else {
          recordEventImpact(eventHistory, "product", loaded.event.payload.product_id, loaded.event.id);
        }
        break;
      }
      case "CapabilityChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "CapabilityChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.capability.has(loaded.event.payload.capability_id)) {
          errors.push({
            path: loaded.path,
            message: `CapabilityChanged references missing capability '${loaded.event.payload.capability_id}'`,
          });
        } else {
          recordEventImpact(eventHistory, "capability", loaded.event.payload.capability_id, loaded.event.id);
        }
        break;
      }
      case "CapabilityStatusChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "CapabilityStatusChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.capability.has(loaded.event.payload.capability_id)) {
          errors.push({
            path: loaded.path,
            message: `CapabilityStatusChanged references missing capability '${loaded.event.payload.capability_id}'`,
          });
        }
        if (!CAPABILITY_STATUSES.includes(loaded.event.payload.status)) {
          errors.push({
            path: loaded.path,
            message: `CapabilityStatusChanged uses invalid status '${loaded.event.payload.status}'`,
          });
        }
        if (entityIds.capability.has(loaded.event.payload.capability_id)) {
          recordEventImpact(eventHistory, "capability", loaded.event.payload.capability_id, loaded.event.id);
        }
        break;
      }
      case "TestCreated": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "TestCreated requires ProductCreated to exist first",
          });
        }
        recordUniqueEntity(entityIds.test, loaded.event.payload.test_id, loaded.path, "test", errors);
        if (!entityIds.acceptance_criterion.has(loaded.event.payload.acceptance_criterion_id)) {
          errors.push({
            path: loaded.path,
            message: `TestCreated references missing acceptance criterion '${loaded.event.payload.acceptance_criterion_id}'`,
          });
        } else {
          currentTestAcceptanceCriteria.set(loaded.event.payload.test_id, loaded.event.payload.acceptance_criterion_id);
        }

        // Legacy tests are identified by where they were; scenarios by what they check.
        const payload = loaded.event.payload;
        const signature = payload.description !== undefined
          ? [payload.acceptance_criterion_id, payload.description].join("|")
          : [payload.acceptance_criterion_id, payload.file_path, payload.test_name].join("|");
        if (testSignatures.has(signature)) {
          errors.push({
            path: loaded.path,
            message: `Duplicate test signature '${signature}'`,
          });
        } else {
          testSignatures.add(signature);
        }

        recordEventImpact(eventHistory, "test", loaded.event.payload.test_id, loaded.event.id);
        if (entityIds.acceptance_criterion.has(loaded.event.payload.acceptance_criterion_id)) {
          recordEventImpact(eventHistory, "acceptance_criterion", loaded.event.payload.acceptance_criterion_id, loaded.event.id);
        }
        break;
      }
      case "TestChanged": {
        if (!productCreated) {
          errors.push({
            path: loaded.path,
            message: "TestChanged requires ProductCreated to exist first",
          });
        }
        if (!entityIds.test.has(loaded.event.payload.test_id)) {
          errors.push({
            path: loaded.path,
            message: `TestChanged references missing test '${loaded.event.payload.test_id}'`,
          });
        } else {
          recordEventImpact(eventHistory, "test", loaded.event.payload.test_id, loaded.event.id);
        }
        break;
      }
      case "WorkPackageAdded": {
        if (!productCreated) {
          errors.push({ path: loaded.path, message: "WorkPackageAdded requires ProductCreated to exist first" });
        }
        const id = loaded.event.payload.work_package_id;
        recordUniqueEntity(entityIds.work_package, id, loaded.path, "work package", errors);
        workPackageDependencies.set(id, new Set());
        workPackageContext.set(id, new Set());
        recordEventImpact(eventHistory, "work_package", id, loaded.event.id);
        break;
      }
      case "WorkPackageChanged": {
        const id = loaded.event.payload.work_package_id;
        if (!entityIds.work_package.has(id)) {
          errors.push({ path: loaded.path, message: `WorkPackageChanged references missing work package '${id}'` });
        } else {
          recordEventImpact(eventHistory, "work_package", id, loaded.event.id);
        }
        break;
      }
      case "WorkPackageDependencyAdded":
      case "WorkPackageDependencyRemoved": {
        const { work_package_id: id, depends_on_work_package_id: linkedId } = loaded.event.payload;
        if (validateWorkPackageLink(loaded, id, linkedId, "depend on", entityIds, errors)) {
          const links = workPackageDependencies.get(id)!;
          if (loaded.event.type === "WorkPackageDependencyAdded") {
            const loop = dependencyLoop((workPackageId) => workPackageDependencies.get(workPackageId) ?? [], id, linkedId);
            if (links.has(linkedId)) {
              errors.push({ path: loaded.path, message: `WorkPackageDependencyAdded: work package '${id}' already depends on '${linkedId}'` });
            } else if (loop) {
              errors.push({ path: loaded.path, message: `WorkPackageDependencyAdded would make a loop of dependencies: ${describeLoop(loop)}` });
            } else {
              links.add(linkedId);
            }
          } else if (!links.delete(linkedId)) {
            errors.push({ path: loaded.path, message: `WorkPackageDependencyRemoved: work package '${id}' does not depend on '${linkedId}'` });
          }
          recordEventImpact(eventHistory, "work_package", id, loaded.event.id);
        }
        break;
      }
      case "WorkPackageContextAdded":
      case "WorkPackageContextRemoved": {
        const { work_package_id: id, context_work_package_id: linkedId } = loaded.event.payload;
        if (validateWorkPackageLink(loaded, id, linkedId, "refer to", entityIds, errors)) {
          const links = workPackageContext.get(id)!;
          if (loaded.event.type === "WorkPackageContextAdded") {
            if (links.has(linkedId)) {
              errors.push({ path: loaded.path, message: `WorkPackageContextAdded: work package '${id}' already refers to '${linkedId}' for context` });
            } else {
              links.add(linkedId);
            }
          } else if (!links.delete(linkedId)) {
            errors.push({ path: loaded.path, message: `WorkPackageContextRemoved: work package '${id}' does not refer to '${linkedId}' for context` });
          }
          recordEventImpact(eventHistory, "work_package", id, loaded.event.id);
        }
        break;
      }
      case "DeliverableAdded": {
        const { deliverable_id: id, work_package_id: workPackageId, kind } = loaded.event.payload;
        recordUniqueEntity(entityIds.deliverable, id, loaded.path, "deliverable", errors);
        if (!entityIds.work_package.has(workPackageId)) {
          errors.push({ path: loaded.path, message: `DeliverableAdded references missing work package '${workPackageId}'` });
        }
        deliverables.set(id, { kind, workPackageId, status: "not_started" });
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "DeliverableChanged": {
        const id = loaded.event.payload.deliverable_id;
        const deliverable = deliverables.get(id);
        if (!deliverable) {
          errors.push({ path: loaded.path, message: `DeliverableChanged references missing deliverable '${id}'` });
          break;
        }
        if (deliverable.kind === "criteria" && loaded.event.payload.done_when !== undefined) {
          errors.push({ path: loaded.path, message: `DeliverableChanged gives criteria deliverable '${id}' a done_when; it is done when its criteria are` });
        }
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "DeliverableMovedToWorkPackage": {
        const { deliverable_id: id, work_package_id: workPackageId } = loaded.event.payload;
        const deliverable = deliverables.get(id);
        if (!deliverable) {
          errors.push({ path: loaded.path, message: `DeliverableMovedToWorkPackage references missing deliverable '${id}'` });
          break;
        }
        if (!entityIds.work_package.has(workPackageId)) {
          errors.push({ path: loaded.path, message: `DeliverableMovedToWorkPackage references missing work package '${workPackageId}'` });
        } else if (deliverable.workPackageId === workPackageId) {
          errors.push({ path: loaded.path, message: `DeliverableMovedToWorkPackage would not change the work package for deliverable '${id}'` });
        } else {
          deliverable.workPackageId = workPackageId;
        }
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "DeliverableCriterionAdded": {
        const { deliverable_id: id, acceptance_criterion_id: criterionId } = loaded.event.payload;
        const deliverable = deliverables.get(id);
        if (!deliverable) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionAdded references missing deliverable '${id}'` });
          break;
        }
        if (deliverable.kind !== "criteria") {
          errors.push({ path: loaded.path, message: `DeliverableCriterionAdded adds a criterion to deliverable '${id}', which is not a criteria deliverable` });
        } else if (!entityIds.acceptance_criterion.has(criterionId)) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionAdded references missing acceptance criterion '${criterionId}'` });
        } else if (criterionDeliverables.has(criterionId)) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionAdded adds acceptance criterion '${criterionId}', which is already in deliverable '${criterionDeliverables.get(criterionId)}'` });
        } else {
          criterionDeliverables.set(criterionId, id);
        }
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "DeliverableCriterionRemoved": {
        const { deliverable_id: id, acceptance_criterion_id: criterionId } = loaded.event.payload;
        if (!deliverables.has(id)) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionRemoved references missing deliverable '${id}'` });
          break;
        }
        if (criterionDeliverables.get(criterionId) !== id) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionRemoved: deliverable '${id}' does not contain acceptance criterion '${criterionId}'` });
        } else {
          criterionDeliverables.delete(criterionId);
        }
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "DeliverableCriterionMoved": {
        const { acceptance_criterion_id: criterionId, from_deliverable_id: fromId, to_deliverable_id: toId } = loaded.event.payload;
        const to = deliverables.get(toId);
        if (!deliverables.has(fromId) || !to) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionMoved references missing deliverable '${deliverables.has(fromId) ? toId : fromId}'` });
          break;
        }
        if (criterionDeliverables.get(criterionId) !== fromId) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionMoved: deliverable '${fromId}' does not contain acceptance criterion '${criterionId}'` });
        } else if (to.kind !== "criteria") {
          errors.push({ path: loaded.path, message: `DeliverableCriterionMoved moves a criterion to deliverable '${toId}', which is not a criteria deliverable` });
        } else if (fromId === toId) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionMoved would not change the deliverable for acceptance criterion '${criterionId}'` });
        } else {
          criterionDeliverables.set(criterionId, toId);
        }
        recordEventImpact(eventHistory, "deliverable", fromId, loaded.event.id);
        recordEventImpact(eventHistory, "deliverable", toId, loaded.event.id);
        break;
      }
      case "DeliverableCriterionUpdated": {
        const { deliverable_id: id, acceptance_criterion_id: criterionId } = loaded.event.payload;
        if (!deliverables.has(id)) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionUpdated references missing deliverable '${id}'` });
          break;
        }
        if (criterionDeliverables.get(criterionId) !== id) {
          errors.push({ path: loaded.path, message: `DeliverableCriterionUpdated: deliverable '${id}' does not contain acceptance criterion '${criterionId}'` });
        }
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "DeliverableStatusChanged": {
        const { deliverable_id: id } = loaded.event.payload;
        const deliverable = deliverables.get(id);
        if (!deliverable) {
          errors.push({ path: loaded.path, message: `DeliverableStatusChanged references missing deliverable '${id}'` });
          break;
        }
        deliverable.status = loaded.event.payload.status;
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "DeliverableDeprecated": {
        const id = loaded.event.payload.deliverable_id;
        const deliverable = deliverables.get(id);
        if (!deliverable) {
          errors.push({ path: loaded.path, message: `DeliverableDeprecated references missing deliverable '${id}'` });
          break;
        }
        if (deliverable.deprecated) {
          errors.push({ path: loaded.path, message: `DeliverableDeprecated: deliverable '${id}' is already deprecated` });
        }
        deliverable.deprecated = true;
        // Its criteria are free to be planned again in other deliverables.
        for (const [criterionId, deliverableId] of [...criterionDeliverables]) {
          if (deliverableId === id) {
            criterionDeliverables.delete(criterionId);
          }
        }
        recordEventImpact(eventHistory, "deliverable", id, loaded.event.id);
        break;
      }
      case "WorkPackageDelivered": {
        const id = loaded.event.payload.work_package_id;
        if (!entityIds.work_package.has(id)) {
          errors.push({ path: loaded.path, message: `WorkPackageDelivered references missing work package '${id}'` });
          break;
        }
        if (deliveredWorkPackages.has(id)) {
          errors.push({ path: loaded.path, message: `WorkPackageDelivered: work package '${id}' is already delivered` });
          break;
        }
        const own = [...deliverables].filter(([, deliverable]) => deliverable.workPackageId === id && !deliverable.deprecated);
        const notDone = own.filter(([, deliverable]) => deliverable.status !== "done").map(([deliverableId]) => deliverableId);
        if (own.length === 0) {
          errors.push({ path: loaded.path, message: `WorkPackageDelivered: work package '${id}' has no deliverables that are not deprecated` });
        } else if (notDone.length > 0) {
          errors.push({ path: loaded.path, message: `WorkPackageDelivered: work package '${id}' has deliverables that are not done: ${notDone.join(", ")}` });
        }
        deliveredWorkPackages.add(id);
        // Its criteria are free to be planned again in new deliverables.
        const ownIds = new Set(own.map(([deliverableId]) => deliverableId));
        for (const [criterionId, deliverableId] of [...criterionDeliverables]) {
          if (ownIds.has(deliverableId)) {
            criterionDeliverables.delete(criterionId);
          }
        }
        recordEventImpact(eventHistory, "work_package", id, loaded.event.id);
        break;
      }
      default: {
        assertNever(loaded.event);
      }
    }
  }

  if (!productCreated) {
    errors.push({
      path: eventsRoot,
      message: "A ProductCreated event is required",
    });
  }

  return errors;
}

function validateConcurrencyPreconditions(
  loaded: LoadedEvent,
  entityIds: EntityIdMaps,
  eventHistory: EntityEventHistory,
  errors: ValidationError[],
): void {
  const preconditions = loaded.event.metadata?.concurrency?.preconditions ?? [];
  const seen = new Set<string>();

  for (const precondition of preconditions) {
    const key = `${precondition.entity_type}:${precondition.entity_id}`;
    if (seen.has(key)) {
      errors.push({
        path: loaded.path,
        message: `Duplicate concurrency precondition for ${precondition.entity_type} '${precondition.entity_id}'`,
      });
      continue;
    }
    seen.add(key);

    if (!entityIds[precondition.entity_type].has(precondition.entity_id)) {
      errors.push({
        path: loaded.path,
        message: `Concurrency precondition references missing ${precondition.entity_type} '${precondition.entity_id}'`,
      });
      continue;
    }

    if (precondition.expected_last_entity_event_id) {
      const affectingEventIds = eventHistory[precondition.entity_type].get(precondition.entity_id) ?? [];
      if (!affectingEventIds.includes(precondition.expected_last_entity_event_id)) {
        errors.push({
          path: loaded.path,
          message: `Concurrency precondition expected_last_entity_event_id '${precondition.expected_last_entity_event_id}' does not reference a prior event affecting ${precondition.entity_type} '${precondition.entity_id}'`,
        });
      }
    }
  }
}

function createEntityEventHistory(): EntityEventHistory {
  return {
    product: new Map<string, string[]>(),
    capability: new Map<string, string[]>(),
    feature: new Map<string, string[]>(),
    requirement: new Map<string, string[]>(),
    acceptance_criterion: new Map<string, string[]>(),
    test: new Map<string, string[]>(),
    work_package: new Map<string, string[]>(),
    deliverable: new Map<string, string[]>(),
  };
}

/**
 * Checks that a link between two work packages names two different work
 * packages that exist. Returns whether the link can be applied.
 */
function validateWorkPackageLink(
  loaded: LoadedEvent,
  workPackageId: string,
  linkedId: string,
  verb: "depend on" | "refer to",
  entityIds: EntityIdMaps,
  errors: ValidationError[],
): boolean {
  let valid = true;
  for (const id of [workPackageId, linkedId]) {
    if (!entityIds.work_package.has(id)) {
      errors.push({ path: loaded.path, message: `${loaded.event.type} references missing work package '${id}'` });
      valid = false;
    }
  }
  if (valid && workPackageId === linkedId) {
    errors.push({ path: loaded.path, message: `${loaded.event.type}: work package '${workPackageId}' cannot ${verb} itself` });
    valid = false;
  }
  return valid;
}

function recordEventImpact(
  history: EntityEventHistory,
  entityType: EntityType,
  entityId: string,
  eventId: string,
): void {
  const current = history[entityType].get(entityId) ?? [];
  history[entityType].set(entityId, [...current, eventId]);
}

function recordUniqueEntity(
  seen: Map<string, string>,
  id: string,
  filePath: string,
  label: string,
  errors: ValidationError[],
): void {
  const duplicatePath = seen.get(id);
  if (duplicatePath) {
    errors.push({
      path: filePath,
      message: `Duplicate ${label} id '${id}' also found in ${duplicatePath}`,
    });
    return;
  }

  seen.set(id, filePath);
}

function assertNever(value: never): never {
  throw new Error(`Unexpected event type: ${JSON.stringify(value)}`);
}

export function summarizeEvents(events: LoadedEvent[]): Record<ProductEvent["type"], number> {
  return events.reduce<Record<ProductEvent["type"], number>>(
    (summary, { event }) => {
      summary[event.type] += 1;
      return summary;
    },
    {
      ProductCreated: 0,
      CapabilityAdded: 0,
      FeatureAdded: 0,
      RequirementAdded: 0,
      AcceptanceCriterionAdded: 0,
      FeatureChanged: 0,
      RequirementChanged: 0,
      AcceptanceCriterionChanged: 0,
      FeatureMovedToCapability: 0,
      RequirementMovedToFeature: 0,
      FeatureDeprecated: 0,
      FeatureStatusChanged: 0,
      CapabilityStatusChanged: 0,
      TestCreated: 0,
      TestChanged: 0,
      ProductChanged: 0,
      CapabilityChanged: 0,
      RequirementDeprecated: 0,
      AcceptanceCriterionDeprecated: 0,
      TestDeprecated: 0,
      AcceptanceCriterionMovedToRequirement: 0,
      TestMovedToAcceptanceCriterion: 0,
      WorkPackageAdded: 0,
      WorkPackageChanged: 0,
      WorkPackageDependencyAdded: 0,
      WorkPackageDependencyRemoved: 0,
      WorkPackageContextAdded: 0,
      WorkPackageContextRemoved: 0,
      DeliverableAdded: 0,
      DeliverableChanged: 0,
      DeliverableMovedToWorkPackage: 0,
      DeliverableCriterionAdded: 0,
      DeliverableCriterionRemoved: 0,
      DeliverableCriterionMoved: 0,
      DeliverableCriterionUpdated: 0,
      DeliverableStatusChanged: 0,
      WorkPackageDelivered: 0,
      DeliverableDeprecated: 0,
    },
  );
}
