// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";
import type { LoadedEvent } from "../validation/types.js";
import { prepareModelOutput } from "../util/generatedOutput.js";
import { slugify } from "../util/slug.js";
import { toGeneratedMarkdown } from "../util/markdown.js";
import { toGeneratedYaml } from "../util/yaml.js";
import { replayEvents, requireEntityRevision } from "./replay.js";
import { renderProjectDocument } from "./projectDocument.js";
import type {
  ProductModelState,
  ProjectionSummary,
} from "./types.js";
import { criterionChange, isCriterionOutOfDate, snapshotToPayload, startingToPayload } from "../domain/deliverables.js";
import { liveDeliverables, workPackageStatus } from "../domain/workPackages.js";

export const DEFAULT_MODEL_ROOT = path.resolve(process.cwd(), "product-model");

export async function projectModel(
  eventsRoot = DEFAULT_EVENTS_ROOT,
  modelRoot = DEFAULT_MODEL_ROOT,
): Promise<ProjectionSummary> {
  const validation = await validateEvents(eventsRoot);
  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Event validation failed:\n${details}`);
  }

  return projectValidatedModel(validation.events, modelRoot);
}

export async function projectValidatedModel(events: LoadedEvent[], modelRoot = DEFAULT_MODEL_ROOT): Promise<ProjectionSummary> {
  const state = replayEvents(events);
  const summary = buildProjectionSummary(events, state);

  await prepareModelOutput(modelRoot);
  await mkdir(modelRoot, { recursive: true });

  await Promise.all([
    writeProductFile(modelRoot, state, summary),
    writeProjectDocumentFile(modelRoot, state, summary),
    writeCapabilityFiles(modelRoot, state),
    writeFeatureFiles(modelRoot, state),
    writeRequirementFiles(modelRoot, state),
    writeAcceptanceCriterionFiles(modelRoot, state),
    writeTestFiles(modelRoot, state),
    writeWorkPackageFiles(modelRoot, state),
    writeIndexes(modelRoot, state, summary),
  ]);

  return summary;
}

function buildProjectionSummary(events: LoadedEvent[], state: ProductModelState): ProjectionSummary {
  const lastEvent = events.at(-1);
  if (!lastEvent) {
    throw new Error("Cannot build projection summary for an empty event stream");
  }

  return {
    eventCount: events.length,
    capabilityCount: state.capabilities.size,
    featureCount: state.features.size,
    requirementCount: state.requirements.size,
    acceptanceCriterionCount: state.acceptanceCriteria.size,
    testCount: state.tests.size,
    lastEventId: lastEvent.event.id,
    lastOccurredAt: lastEvent.event.occurred_at,
  };
}

async function writeProductFile(modelRoot: string, state: ProductModelState, summary: ProjectionSummary): Promise<void> {
  const capabilityIds = sortById([...state.capabilities.values()]).map((capability) => capability.id);

  const productDocument = {
    id: state.product.id,
    name: state.product.name,
    description: state.product.description,
    capability_ids: capabilityIds,
    counts: {
      capabilities: summary.capabilityCount,
      features: summary.featureCount,
      requirements: summary.requirementCount,
      acceptance_criteria: summary.acceptanceCriterionCount,
      tests: summary.testCount,
      events: summary.eventCount,
    },
    projection: {
      last_event_id: summary.lastEventId,
      last_occurred_at: summary.lastOccurredAt,
    },
  };

  await writeGeneratedYaml(path.join(modelRoot, "product.yaml"), productDocument);
}

async function writeProjectDocumentFile(
  modelRoot: string,
  state: ProductModelState,
  summary: ProjectionSummary,
): Promise<void> {
  const document = renderProjectDocument(state, summary);
  await writeGeneratedMarkdown(path.join(modelRoot, "project.md"), document);
}

async function writeCapabilityFiles(modelRoot: string, state: ProductModelState): Promise<void> {
  const capabilities = sortById([...state.capabilities.values()]);

  await Promise.all(
    capabilities.map(async (capability) => {
      const revision = requireEntityRevision(state, "capability", capability.id);
      const document = {
        id: capability.id,
        name: capability.name,
        description: capability.description,
        revision: revision.revision,
        last_event_id: revision.lastEventId,
        status: capability.status,
        ...(capability.statusReason ? { status_reason: capability.statusReason } : {}),
        feature_ids: [...capability.featureIds].sort(),
      };

      await writeGeneratedYaml(
        path.join(modelRoot, "capabilities", `${capability.id}-${slugify(capability.name)}.yaml`),
        document,
      );
    }),
  );
}

async function writeFeatureFiles(modelRoot: string, state: ProductModelState): Promise<void> {
  const features = sortById([...state.features.values()]);

  await Promise.all(
    features.map(async (feature) => {
      const revision = requireEntityRevision(state, "feature", feature.id);
      const document = {
        id: feature.id,
        capability_id: feature.capabilityId,
        name: feature.name,
        description: feature.description,
        revision: revision.revision,
        last_event_id: revision.lastEventId,
        status: feature.status,
        ...(feature.statusReason ? { status_reason: feature.statusReason } : {}),
        ...(feature.deprecatedReason ? { deprecated_reason: feature.deprecatedReason } : {}),
        requirement_ids: [...feature.requirementIds].sort(),
      };

      await writeGeneratedYaml(
        path.join(modelRoot, "features", `${feature.id}-${slugify(feature.name)}.yaml`),
        document,
      );
    }),
  );
}

async function writeRequirementFiles(modelRoot: string, state: ProductModelState): Promise<void> {
  const requirements = sortById([...state.requirements.values()]);

  await Promise.all(
    requirements.map(async (requirement) => {
      const revision = requireEntityRevision(state, "requirement", requirement.id);
      const document = {
        id: requirement.id,
        feature_id: requirement.featureId,
        description: requirement.description,
        revision: revision.revision,
        last_event_id: revision.lastEventId,
        acceptance_criterion_ids: [...requirement.acceptanceCriterionIds].sort(),
        ...deprecationFields(requirement),
      };

      await writeGeneratedYaml(path.join(modelRoot, "requirements", `${requirement.id}.yaml`), document);
    }),
  );
}

async function writeAcceptanceCriterionFiles(modelRoot: string, state: ProductModelState): Promise<void> {
  const acceptanceCriteria = sortById([...state.acceptanceCriteria.values()]);

  await Promise.all(
    acceptanceCriteria.map(async (acceptanceCriterion) => {
      const revision = requireEntityRevision(state, "acceptance_criterion", acceptanceCriterion.id);
      const document = {
        id: acceptanceCriterion.id,
        requirement_id: acceptanceCriterion.requirementId,
        text: acceptanceCriterion.text,
        revision: revision.revision,
        last_event_id: revision.lastEventId,
        tests: buildTestIdsForAcceptanceCriterion(state, acceptanceCriterion.id),
        ...deprecationFields(acceptanceCriterion),
      };

      await writeGeneratedYaml(
        path.join(modelRoot, "acceptance-criteria", `${acceptanceCriterion.id}.yaml`),
        document,
      );
    }),
  );
}

async function writeTestFiles(modelRoot: string, state: ProductModelState): Promise<void> {
  const tests = sortById([...state.tests.values()]);

  await Promise.all(
    tests.map(async (test) => {
      const revision = requireEntityRevision(state, "test", test.id);
      const document = {
        id: test.id,
        acceptance_criterion_id: test.acceptanceCriterionId,
        ...testDetails(test),
        revision: revision.revision,
        last_event_id: revision.lastEventId,
        ...deprecationFields(test),
      };

      await writeGeneratedYaml(path.join(modelRoot, "tests", `${test.id}.yaml`), document);
    }),
  );
}

async function writeIndexes(modelRoot: string, state: ProductModelState, summary: ProjectionSummary): Promise<void> {
  const capabilities = sortById([...state.capabilities.values()]);
  const capabilityMap = {
    product_id: state.product.id,
    capabilities: capabilities.map((capability) => ({
      capability_id: capability.id,
      capability_name: capability.name,
      status: capability.status,
      ...(capability.statusReason ? { status_reason: capability.statusReason } : {}),
      feature_ids: [...capability.featureIds].sort(),
    })),
  };

  const traceabilityMatrix = {
    product_id: state.product.id,
    projected_from: {
      event_count: summary.eventCount,
      test_count: summary.testCount,
      last_event_id: summary.lastEventId,
      last_occurred_at: summary.lastOccurredAt,
    },
    capabilities: capabilities.map((capability) => ({
      capability_id: capability.id,
      capability_name: capability.name,
      features: [...capability.featureIds]
        .sort()
        .map((featureId) => buildFeatureTraceability(state, featureId)),
    })),
  };

  const testCatalog = {
    product_id: state.product.id,
    test_count: summary.testCount,
    tests: sortById([...state.tests.values()]).map((test) => ({
      id: test.id,
      acceptance_criterion_id: test.acceptanceCriterionId,
      ...testDetails(test),
      ...deprecationFields(test),
    })),
  };

  const readiness = {
    product_id: state.product.id,
    implementation_ready_features: sortById([...state.features.values()])
      .filter((feature) => feature.status === "implementation_ready")
      .map((feature) => feature.id),
    capabilities: capabilities.map((capability) => ({
      capability_id: capability.id,
      status: capability.status,
      ...(capability.statusReason ? { status_reason: capability.statusReason } : {}),
    })),
    features: sortById([...state.features.values()]).map((feature) => ({
      feature_id: feature.id,
      capability_id: feature.capabilityId,
      status: feature.status,
      ...(feature.statusReason ? { status_reason: feature.statusReason } : {}),
      ...(feature.deprecatedReason ? { deprecated_reason: feature.deprecatedReason } : {}),
    })),
  };

  await Promise.all([
    writeGeneratedYaml(path.join(modelRoot, "indexes", "capability-map.yaml"), capabilityMap),
    writeGeneratedYaml(path.join(modelRoot, "indexes", "traceability-matrix.yaml"), traceabilityMatrix),
    writeGeneratedYaml(path.join(modelRoot, "indexes", "tests.yaml"), testCatalog),
    writeGeneratedYaml(path.join(modelRoot, "indexes", "readiness.yaml"), readiness),
  ]);
}

/** One file for each work package, with its links and brief. */
async function writeWorkPackageFiles(modelRoot: string, state: ProductModelState): Promise<void> {
  await Promise.all(
    sortById([...state.workPackages.values()]).map(async (workPackage) => {
      const revision = requireEntityRevision(state, "work_package", workPackage.id);
      const document = {
        id: workPackage.id,
        name: workPackage.name,
        ...(workPackage.size !== undefined ? { size: workPackage.size } : {}),
        revision: revision.revision,
        last_event_id: revision.lastEventId,
        depends_on: workPackage.dependsOn,
        context: workPackage.context,
        brief: workPackage.brief,
        status: workPackageStatus(
          liveDeliverables(state, workPackage.id),
          workPackage.delivered !== undefined,
        ),
        ...(workPackage.delivered !== undefined ? { evidence: workPackage.delivered } : {}),
        ...deliverablesAndOutOfDate(state, workPackage.deliverableIds),
      };

      await writeGeneratedYaml(
        path.join(modelRoot, "work-packages", `${workPackage.id}-${slugify(workPackage.name)}.yaml`),
        document,
      );
    }),
  );
}

/** One deliverable as its work package's file shows it, with its criteria, what each is to become, and whether any is out of date. */
function deliverableDocument(state: ProductModelState, deliverableId: string) {
  const deliverable = state.deliverables.get(deliverableId);
  if (!deliverable) {
    throw new Error(`Missing deliverable '${deliverableId}' while writing work packages`);
  }
  const revision = requireEntityRevision(state, "deliverable", deliverable.id);
  const criteria = deliverable.criteria.map((criterion) => ({
    acceptance_criterion_id: criterion.acceptanceCriterionId,
    change: criterionChange(criterion),
    out_of_date: isCriterionOutOfDate(state, criterion),
    starting: startingToPayload(criterion.starting),
    target: snapshotToPayload(criterion.target),
  }));
  return {
    id: deliverable.id,
    kind: deliverable.kind,
    name: deliverable.name,
    description: deliverable.description,
    ...(deliverable.doneWhen !== undefined ? { done_when: deliverable.doneWhen } : {}),
    status: deliverable.status,
    ...(deliverable.statusReason !== undefined ? { status_reason: deliverable.statusReason } : {}),
    ...(deliverable.evidence !== undefined ? { evidence: deliverable.evidence } : {}),
    ...(deliverable.deprecatedReason !== undefined ? { deprecated: true, deprecated_reason: deliverable.deprecatedReason } : {}),
    revision: revision.revision,
    last_event_id: revision.lastEventId,
    out_of_date: criteria.some((criterion) => criterion.out_of_date),
    ...(deliverable.kind === "criteria" ? { criteria } : {}),
  };
}

/** A work package's deliverables, and whether any of them is out of date. */
function deliverablesAndOutOfDate(state: ProductModelState, deliverableIds: string[]) {
  const deliverables = deliverableIds.map((deliverableId) => deliverableDocument(state, deliverableId));
  // A deprecated deliverable no longer counts towards its work package.
  return { out_of_date: deliverables.some((deliverable) => deliverable.out_of_date && !("deprecated" in deliverable)), deliverables };
}

function buildFeatureTraceability(state: ProductModelState, featureId: string) {
  const feature = state.features.get(featureId);
  if (!feature) {
    throw new Error(`Missing feature '${featureId}' while building traceability index`);
  }

  return {
    feature_id: feature.id,
    feature_name: feature.name,
    status: feature.status,
    ...(feature.statusReason ? { status_reason: feature.statusReason } : {}),
    ...(feature.deprecatedReason ? { deprecated_reason: feature.deprecatedReason } : {}),
    requirements: [...feature.requirementIds].sort().map((requirementId) => buildRequirementTraceability(state, requirementId)),
  };
}

function buildRequirementTraceability(state: ProductModelState, requirementId: string) {
  const requirement = state.requirements.get(requirementId);
  if (!requirement) {
    throw new Error(`Missing requirement '${requirementId}' while building traceability index`);
  }

  return {
    requirement_id: requirement.id,
    description: requirement.description,
    ...deprecationFields(requirement),
    acceptance_criteria: [...requirement.acceptanceCriterionIds]
      .sort()
      .map((acceptanceCriterionId) => buildAcceptanceCriterionTraceability(state, acceptanceCriterionId)),
  };
}

function buildAcceptanceCriterionTraceability(state: ProductModelState, acceptanceCriterionId: string) {
  const acceptanceCriterion = state.acceptanceCriteria.get(acceptanceCriterionId);
  if (!acceptanceCriterion) {
    throw new Error(
      `Missing acceptance criterion '${acceptanceCriterionId}' while building traceability index`,
    );
  }

  return {
    acceptance_criterion_id: acceptanceCriterion.id,
    text: acceptanceCriterion.text,
    ...deprecationFields(acceptanceCriterion),
    tests: buildTestIdsForAcceptanceCriterion(state, acceptanceCriterion.id),
  };
}

/** deprecated and deprecated_reason for a deprecated requirement, acceptance criterion or test scenario; nothing otherwise. */
function deprecationFields(entity: { deprecatedReason?: string }) {
  return entity.deprecatedReason !== undefined ? { deprecated: true, deprecated_reason: entity.deprecatedReason } : {};
}

function buildTestIdsForAcceptanceCriterion(state: ProductModelState, acceptanceCriterionId: string): string[] {
  return sortById(
    [...state.tests.values()].filter((test) => test.acceptanceCriterionId === acceptanceCriterionId),
  ).map((test) => test.id);
}

/** The scenario description, plus the file path and test name recorded by tests created before descriptions existed, and any platforms it does not apply to. */
function testDetails(test: { description?: string; filePath?: string; testName?: string; excludedPlatforms?: string[] }) {
  return {
    ...(test.description !== undefined ? { description: test.description } : {}),
    ...(test.filePath !== undefined ? { file_path: test.filePath } : {}),
    ...(test.testName !== undefined ? { test_name: test.testName } : {}),
    ...(test.excludedPlatforms !== undefined ? { excluded_platforms: test.excludedPlatforms } : {}),
  };
}

async function writeGeneratedYaml(filePath: string, document: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, toGeneratedYaml(document), "utf8");
}

async function writeGeneratedMarkdown(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, toGeneratedMarkdown(content), "utf8");
}

function sortById<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.id.localeCompare(b.id));
}
