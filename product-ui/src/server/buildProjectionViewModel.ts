// SPDX-License-Identifier: GPL-3.0-or-later
import {
  CAPABILITY_STATUS_DESCRIPTIONS,
  FEATURE_STATUS_DESCRIPTIONS,
} from "../../../product-tools/src/domain/status.js";
import { getEntityRevision } from "../../../product-tools/src/projection/replay.js";
import type { ProductModelState } from "../../../product-tools/src/projection/types.js";
import type { DeliverableStatus, DeliveryEvidence, EntityType, ProductEvent } from "../../../product-tools/src/schemas/events.js";
import type { LoadedEvent } from "../../../product-tools/src/validation/types.js";
import type { GitFacts } from "../../../product-tools/src/testResults/gitFacts.js";
import {
  projectTestResults,
  type PlatformResultState,
  type TestResult,
  type TestResultsProjection,
} from "../../../product-tools/src/testResults/projectResults.js";
import {
  formatStatusLabel,
  PROJECTION_VIEW_MODEL_SCHEMA_VERSION,
  type AcceptanceCriterionView,
  type CapabilityView,
  type ChangeView,
  type FeatureView,
  type ProjectionViewModel,
  type RequirementView,
  type RevisionView,
  type TestResultView,
  type NodeTestStatusView,
  type PlatformResultsView,
  type TestView,
  type CriterionSnapshotView,
  type DeliverableView,
  type DeliveryEvidenceView,
  type PlannedCriterionView,
  type WorkPackageView,
} from "../contract/projectionViewModel.js";
import { criterionChange, isCriterionOutOfDate } from "../../../product-tools/src/domain/deliverables.js";
import type { CriterionSnapshot } from "../../../product-tools/src/projection/types.js";
import { markdownToHtml } from "./markdown.js";
import { liveDeliverables, workPackageStatus } from "../../../product-tools/src/domain/workPackages.js";
import type { NodeTestStatus } from "../../../product-tools/src/testResults/projectResults.js";

/** A recorded criterion as the view model shows it, or null when there is none. */
function snapshotView(snapshot: CriterionSnapshot | undefined): CriterionSnapshotView | null {
  return snapshot ? { revision: snapshot.revision, text: snapshot.text, deprecatedReason: snapshot.deprecatedReason ?? null } : null;
}

export type BuildProjectionViewModelOptions = {
  branch?: string | null;
  generatedAt?: string;
  /** Results projected from test-events/. Without them, every test is shown as never run. */
  testResults?: TestResultsProjection;
  /** Folder the results came from, shown in setup instructions. */
  testEventsFolder?: string;
  /** Used to say how many commits ago a result was produced. */
  git?: GitFacts;
};

/**
 * Converts replayed product state into the plain, JSON-serialisable view model
 * consumed by the review UI renderer. Entities are ordered by id, matching
 * product-model/project.md. Each entity's changelog lists exactly the events
 * that replay counted towards its revision, newest first.
 */
export function buildProjectionViewModel(
  state: ProductModelState,
  events: LoadedEvent[],
  options: BuildProjectionViewModelOptions = {},
): ProjectionViewModel {
  const lastEvent = events.at(-1);
  if (!lastEvent) {
    throw new Error("Cannot build a projection view model from an empty event stream");
  }

  const eventsById = new Map(events.map(({ event }) => [event.id, event]));
  const deliverableChanges = deliverableChangesByWorkPackage(events);
  const revisionOf = (entityType: EntityType, entityId: string): RevisionView | null => {
    const revision = getEntityRevision(state, entityType, entityId);
    return revision ? { revision: revision.revision, lastEventId: revision.lastEventId } : null;
  };
  const changesOf = (entityType: EntityType, entityId: string): ChangeView[] => {
    const eventIds = getEntityRevision(state, entityType, entityId)?.eventIds ?? [];
    return eventIds
      .map((eventId) => {
        const event = eventsById.get(eventId);
        if (!event) {
          throw new Error(`Missing event '${eventId}' while building the changelog for ${entityId}`);
        }
        return describeChange(event, entityId);
      })
      .reverse();
  };

  const testResults = options.testResults ?? projectTestResults({
    read: { events: [], problems: [], runs: new Map(), folderExists: false },
    state,
    productEvents: events,
    repoRoot: "",
  });
  const head = options.git?.headCommit() ?? null;
  const resultView = (result: TestResult | null): TestResultView | null =>
    result
      ? {
          status: result.status,
          finishedAt: result.finishedAt,
          runId: result.runId,
          commit: result.commit,
          commitsAgo: result.commit && head && options.git ? options.git.commitsBetween(result.commit, head) : null,
          branch: result.branch,
          dirty: result.dirty,
          source: result.source,
          durationMs: result.durationMs,
          message: result.message,
          flaky: result.flaky,
          platform: result.platform,
          importedFrom: result.importedFrom,
        }
      : null;
  const resultsView = (results: PlatformResultState[]): PlatformResultsView[] =>
    results.map((result) => ({
      platform: result.platform,
      excluded: result.excluded,
      lastResult: resultView(result.lastResult),
      lastPassed: resultView(result.lastPassed),
      failingSince: result.failingSince,
      skippedSince: result.skippedSince,
      runningSince: result.running?.startedAt ?? null,
      stale: result.stale,
      // Only an invalidation after a result matters: without one, the test is simply never run.
      invalidated: result.lastResult && result.invalidated ? { ...result.invalidated } : null,
    }));
  const testStatusOf = (id: string): NodeTestStatusView => {
    const status = testResults.testStatuses.get(id);
    return status ? nodeTestStatusView(status) : { coverage: "no_tests", neverRun: false, platforms: [] };
  };

  const testsByAcceptanceCriterion = new Map<string, TestView[]>();
  for (const test of [...state.tests.values()].sort(byId)) {
    const tests = testsByAcceptanceCriterion.get(test.acceptanceCriterionId) ?? [];
    tests.push({
      kind: "test",
      id: test.id,
      description: test.description ?? null,
      filePath: test.filePath ?? null,
      testName: test.testName ?? null,
      excludedPlatforms: test.excludedPlatforms ?? [],
      deprecatedReason: test.deprecatedReason ?? null,
      revision: revisionOf("test", test.id),
      changes: changesOf("test", test.id),
      results: resultsView(testResults.tests.get(test.id) ?? []),
      testStatus: testStatusOf(test.id),
    });
    testsByAcceptanceCriterion.set(test.acceptanceCriterionId, tests);
  }

  const acceptanceCriterionView = (id: string): AcceptanceCriterionView => {
    const criterion = required(state.acceptanceCriteria.get(id), "acceptance criterion", id);
    return {
      kind: "acceptance_criterion",
      id: criterion.id,
      text: criterion.text,
      deprecatedReason: criterion.deprecatedReason ?? null,
      revision: revisionOf("acceptance_criterion", criterion.id),
      changes: changesOf("acceptance_criterion", criterion.id),
      tests: testsByAcceptanceCriterion.get(criterion.id) ?? [],
      testStatus: testStatusOf(criterion.id),
    };
  };

  const requirementView = (id: string): RequirementView => {
    const requirement = required(state.requirements.get(id), "requirement", id);
    return {
      kind: "requirement",
      id: requirement.id,
      description: requirement.description,
      deprecatedReason: requirement.deprecatedReason ?? null,
      revision: revisionOf("requirement", requirement.id),
      changes: changesOf("requirement", requirement.id),
      acceptanceCriteria: [...requirement.acceptanceCriterionIds].sort().map(acceptanceCriterionView),
      testStatus: testStatusOf(requirement.id),
    };
  };

  const featureView = (id: string): FeatureView => {
    const feature = required(state.features.get(id), "feature", id);
    return {
      kind: "feature",
      id: feature.id,
      name: feature.name,
      description: feature.description,
      status: feature.status,
      statusReason: feature.statusReason ?? null,
      deprecatedReason: feature.deprecatedReason ?? null,
      revision: revisionOf("feature", feature.id),
      changes: changesOf("feature", feature.id),
      requirements: [...feature.requirementIds].sort().map(requirementView),
      testStatus: testStatusOf(feature.id),
    };
  };

  const capabilities: CapabilityView[] = [...state.capabilities.values()].sort(byId).map((capability) => ({
    kind: "capability",
    id: capability.id,
    name: capability.name,
    description: capability.description,
    status: capability.status,
    statusReason: capability.statusReason ?? null,
    revision: revisionOf("capability", capability.id),
    changes: changesOf("capability", capability.id),
    features: [...capability.featureIds].sort().map(featureView),
    testStatus: testStatusOf(capability.id),
  }));

  return {
    schemaVersion: PROJECTION_VIEW_MODEL_SCHEMA_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    source: {
      branch: options.branch ?? null,
      commit: head,
      eventCount: events.length,
      lastEventId: lastEvent.event.id,
      lastOccurredAt: lastEvent.event.occurred_at,
    },
    glossary: {
      capabilityStatuses: { ...CAPABILITY_STATUS_DESCRIPTIONS },
      featureStatuses: { ...FEATURE_STATUS_DESCRIPTIONS },
    },
    product: {
      kind: "product",
      id: state.product.id,
      name: state.product.name,
      description: state.product.description,
      revision: revisionOf("product", state.product.id),
      changes: changesOf("product", state.product.id),
      testStatus: testStatusOf(state.product.id),
    },
    capabilities,
    workPackages: [...state.workPackages.values()].sort(byId).map((workPackage): WorkPackageView => {
      const deliverables = workPackage.deliverableIds.map((deliverableId): DeliverableView => {
        const deliverable = required(state.deliverables.get(deliverableId), "deliverable", deliverableId);
        const criteria = deliverable.criteria.map((criterion): PlannedCriterionView => ({
          acceptanceCriterionId: criterion.acceptanceCriterionId,
          change: criterionChange(criterion),
          outOfDate: isCriterionOutOfDate(state, criterion),
          starting: criterion.starting.source === "unknown"
            ? { source: "unknown", baseBranch: null, commit: null, deliverableId: null, workPackageId: null, criterion: null }
            : criterion.starting.source === "delivered"
              ? { source: "delivered", baseBranch: null, commit: null, deliverableId: criterion.starting.deliverableId, workPackageId: criterion.starting.workPackageId, criterion: snapshotView(criterion.starting.criterion) }
              : { source: "merge_base", baseBranch: criterion.starting.baseBranch, commit: criterion.starting.commit, deliverableId: null, workPackageId: null, criterion: snapshotView(criterion.starting.criterion) },
          target: snapshotView(criterion.target)!,
        }));
        return {
          kind: "deliverable",
          id: deliverable.id,
          workPackageId: deliverable.workPackageId,
          deliverableKind: deliverable.kind,
          name: deliverable.name,
          description: deliverable.description,
          doneWhen: deliverable.doneWhen ?? null,
          status: deliverable.status,
          statusReason: deliverable.statusReason ?? null,
          evidence: evidenceView(deliverable.evidence),
          deprecatedReason: deliverable.deprecatedReason ?? null,
          testStatus: nodeTestStatusView(testResults.testStatusOfAcceptanceCriteria(deliverable.criteria.map((criterion) => criterion.acceptanceCriterionId))),
          outOfDate: criteria.some((criterion) => criterion.outOfDate),
          revision: revisionOf("deliverable", deliverable.id),
          changes: changesOf("deliverable", deliverable.id),
          criteria,
        };
      });
      return {
        kind: "work_package",
        id: workPackage.id,
        name: workPackage.name,
        brief: workPackage.brief,
        briefHtml: markdownToHtml(workPackage.brief),
        size: workPackage.size ?? null,
        status: workPackageStatus(
          liveDeliverables(state, workPackage.id),
          workPackage.delivered !== undefined,
        ),
        evidence: evidenceView(workPackage.delivered),
        testStatus: nodeTestStatusView(
          testResults.testStatusOfAcceptanceCriteria(deliverables.flatMap((deliverable) => deliverable.criteria.map((criterion) => criterion.acceptanceCriterionId))),
        ),
        dependsOn: workPackage.dependsOn,
        context: workPackage.context,
        // A deprecated deliverable no longer counts towards its work package.
        outOfDate: deliverables.some((deliverable) => deliverable.outOfDate && state.deliverables.get(deliverable.id)?.deprecatedReason === undefined),
        revision: revisionOf("work_package", workPackage.id),
        changes: withDeliverableChanges(changesOf("work_package", workPackage.id), deliverableChanges.get(workPackage.id) ?? [], events),
        deliverables,
      };
    }),
    testResults: {
      received: testResults.runCount > 0,
      runCount: testResults.runCount,
      folder: options.testEventsFolder ?? "test-events",
      unreadableLines: testResults.problems.length,
      orphans: [...testResults.orphans].map(([testId, results]) => ({ testId, results: resultsView(results) })),
      declaredPlatforms: testResults.declaredPlatforms,
      recordedPlatforms: testResults.recordedPlatforms,
      ignoredRunCount: testResults.ignoredRunCount,
    },
  };
}

/** Describes an event from the point of view of one entity it affected. */
/** A test status as the view model carries it. */
function nodeTestStatusView(status: NodeTestStatus): NodeTestStatusView {
  return { coverage: status.coverage, neverRun: status.neverRun, platforms: status.platforms.map((platform) => ({ ...platform })) };
}

/**
 * For each work package, the deliverables added to it and moved into or out of
 * it, oldest first. These events count towards the deliverable's revision, not
 * the work package's, but belong in the work package's changelog.
 */
function deliverableChangesByWorkPackage(events: LoadedEvent[]): Map<string, ChangeView[]> {
  const changes = new Map<string, ChangeView[]>();
  const add = (workPackageId: string, event: ProductEvent, summary: string, detail: string | null) => {
    const list = changes.get(workPackageId) ?? [];
    list.push({ eventId: event.id, eventType: event.type, occurredAt: event.occurred_at, actor: { type: event.actor.type, id: event.actor.id }, summary, detail });
    changes.set(workPackageId, list);
  };
  const holder = new Map<string, string>();
  for (const { event } of events) {
    if (event.type === "DeliverableAdded") {
      holder.set(event.payload.deliverable_id, event.payload.work_package_id);
      add(event.payload.work_package_id, event, `Deliverable ${event.payload.deliverable_id} added`, event.payload.name);
    } else if (event.type === "DeliverableMovedToWorkPackage") {
      const { deliverable_id: deliverableId, work_package_id: to } = event.payload;
      const from = holder.get(deliverableId);
      holder.set(deliverableId, to);
      if (from) {
        add(from, event, `Deliverable ${deliverableId} moved to ${to}`, null);
      }
      add(to, event, from ? `Deliverable ${deliverableId} moved here from ${from}` : `Deliverable ${deliverableId} moved here`, null);
    }
  }
  return changes;
}

/** A work package's own changes and those of its deliverables, newest first, in the order the events were replayed. */
function withDeliverableChanges(own: ChangeView[], deliverables: ChangeView[], events: LoadedEvent[]): ChangeView[] {
  const position = new Map(events.map(({ event }, index) => [event.id, index]));
  return [...own, ...deliverables].sort((a, b) => (position.get(b.eventId) ?? 0) - (position.get(a.eventId) ?? 0));
}

/** The commit and test runs that showed a deliverable done or a work package delivered, or null when there are none. */
function evidenceView(evidence: DeliveryEvidence | undefined): DeliveryEvidenceView | null {
  return evidence
    ? {
      commit: evidence.commit ?? null,
      runs: (evidence.runs ?? []).map((run) => ({ runId: run.run_id, source: run.source, platform: run.platform ?? null, commit: run.commit ?? null, dirty: run.dirty })),
    }
    : null;
}

/** How deliverable statuses read in a changelog. */
const DELIVERABLE_STATUS_LABELS: Record<DeliverableStatus, string> = { not_started: "Not started", in_progress: "In progress", done: "Done" };

export function describeChange(event: ProductEvent, entityId: string): ChangeView {
  const [summary, detail] = summarise(event, entityId);
  return {
    eventId: event.id,
    eventType: event.type,
    occurredAt: event.occurred_at,
    actor: { type: event.actor.type, id: event.actor.id },
    summary,
    detail,
  };
}

function summarise(event: ProductEvent, entityId: string): [string, string | null] {
  switch (event.type) {
    case "ProductCreated":
      return ["Product created", event.payload.name];
    case "CapabilityAdded":
      return ["Capability added", event.payload.name];
    case "FeatureAdded":
      return entityId === event.payload.feature_id
        ? ["Feature added", event.payload.name]
        : [`Feature ${event.payload.feature_id} added`, event.payload.name];
    case "RequirementAdded":
      return entityId === event.payload.requirement_id
        ? ["Requirement added", event.payload.description]
        : [`Requirement ${event.payload.requirement_id} added`, event.payload.description];
    case "AcceptanceCriterionAdded":
      return entityId === event.payload.acceptance_criterion_id
        ? ["Acceptance criterion added", event.payload.text]
        : [`Acceptance criterion ${event.payload.acceptance_criterion_id} added`, event.payload.text];
    case "ProductChanged":
    case "CapabilityChanged":
    case "FeatureChanged":
      return describeNameAndDescription(event.payload.name, event.payload.description);
    case "RequirementChanged":
      return ["Description changed", event.payload.description];
    case "AcceptanceCriterionChanged":
      return ["Text changed", event.payload.text];
    case "FeatureMovedToCapability":
      if (entityId === event.payload.feature_id) {
        return [`Moved to ${event.payload.capability_id}`, null];
      }
      return entityId === event.payload.capability_id
        ? [`Feature ${event.payload.feature_id} moved in`, null]
        : [`Feature ${event.payload.feature_id} moved out`, null];
    case "RequirementMovedToFeature":
      if (entityId === event.payload.requirement_id) {
        return [`Moved to ${event.payload.feature_id}`, null];
      }
      return entityId === event.payload.feature_id
        ? [`Requirement ${event.payload.requirement_id} moved in`, null]
        : [`Requirement ${event.payload.requirement_id} moved out`, null];
    case "AcceptanceCriterionMovedToRequirement":
      if (entityId === event.payload.acceptance_criterion_id) {
        return [`Moved to ${event.payload.requirement_id}`, null];
      }
      return entityId === event.payload.requirement_id
        ? [`Acceptance criterion ${event.payload.acceptance_criterion_id} moved in`, null]
        : [`Acceptance criterion ${event.payload.acceptance_criterion_id} moved out`, null];
    case "TestMovedToAcceptanceCriterion":
      if (entityId === event.payload.test_id) {
        return [`Moved to ${event.payload.acceptance_criterion_id}`, null];
      }
      return entityId === event.payload.acceptance_criterion_id
        ? [`Test ${event.payload.test_id} moved in`, null]
        : [`Test ${event.payload.test_id} moved out`, null];
    case "FeatureDeprecated":
    case "RequirementDeprecated":
    case "AcceptanceCriterionDeprecated":
    case "TestDeprecated":
      return ["Deprecated", event.payload.reason];
    case "FeatureStatusChanged":
    case "CapabilityStatusChanged":
      return [`Status changed to ${formatStatusLabel(event.payload.status)}`, event.payload.reason ?? null];
    case "TestCreated": {
      const detail = event.payload.description ?? `${event.payload.test_name} (${event.payload.file_path})`;
      return entityId === event.payload.test_id
        ? ["Test created", detail]
        : [`Test ${event.payload.test_id} created`, detail];
    }
    case "TestChanged": {
      const exclusions = event.payload.excluded_platforms;
      const exclusionText = exclusions === undefined
        ? null
        : exclusions.length > 0 ? `Excluded from ${exclusions.join(", ")}` : "Applies to every platform";
      if (event.payload.description !== undefined) {
        return [exclusionText ? "Description and excluded platforms changed" : "Description changed", exclusionText ? `${event.payload.description} ${exclusionText}.` : event.payload.description];
      }
      return ["Excluded platforms changed", exclusionText];
    }
    case "WorkPackageAdded":
      return ["Work package added", event.payload.name];
    case "WorkPackageChanged": {
      const fields = [event.payload.name !== undefined ? "name" : null, event.payload.brief !== undefined ? "brief" : null, event.payload.size !== undefined ? "size" : null]
        .filter((field): field is string => field !== null);
      const label = fields.length === 1 ? fields[0] : `${fields.slice(0, -1).join(", ")} and ${fields.at(-1)}`;
      return [`${label.charAt(0).toUpperCase()}${label.slice(1)} changed`, event.payload.name ?? event.payload.size ?? null];
    }
    case "WorkPackageDependencyAdded":
      return [`Now depends on ${event.payload.depends_on_work_package_id}`, null];
    case "WorkPackageDependencyRemoved":
      return [`No longer depends on ${event.payload.depends_on_work_package_id}`, null];
    case "WorkPackageContextAdded":
      return [`Refers to ${event.payload.context_work_package_id} for context`, null];
    case "WorkPackageContextRemoved":
      return [`No longer refers to ${event.payload.context_work_package_id} for context`, null];
    case "DeliverableAdded":
      return ["Deliverable added", event.payload.name];
    case "DeliverableChanged":
      return ["Deliverable changed", event.payload.name ?? null];
    case "DeliverableMovedToWorkPackage":
      return [`Moved to ${event.payload.work_package_id}`, null];
    case "DeliverableCriterionAdded":
      return [`Acceptance criterion ${event.payload.acceptance_criterion_id} added`, event.payload.target.text];
    case "DeliverableCriterionRemoved":
      return [`Acceptance criterion ${event.payload.acceptance_criterion_id} removed`, null];
    case "DeliverableCriterionMoved":
      return entityId === event.payload.to_deliverable_id
        ? [`Acceptance criterion ${event.payload.acceptance_criterion_id} moved in`, null]
        : [`Acceptance criterion ${event.payload.acceptance_criterion_id} moved out`, null];
    case "DeliverableCriterionUpdated":
      return [`Acceptance criterion ${event.payload.acceptance_criterion_id} updated`, event.payload.reason];
    case "DeliverableStatusChanged":
      return [`Status set to ${DELIVERABLE_STATUS_LABELS[event.payload.status]}`, event.payload.reason ?? (event.payload.evidence?.commit ? `At commit ${event.payload.evidence.commit.slice(0, 7)}` : null)];
    case "DeliverableDeprecated":
      return ["Deprecated", event.payload.reason];
    case "WorkPackageDelivered":
      return ["Delivered", event.payload.evidence.commit ? `At commit ${event.payload.evidence.commit.slice(0, 7)}` : null];
  }
}

function describeNameAndDescription(name: string | undefined, description: string | undefined): [string, string | null] {
  if (name !== undefined && description !== undefined) {
    return ["Name and description changed", `${name}: ${description}`];
  }
  return name !== undefined ? ["Name changed", name] : ["Description changed", description ?? null];
}

function required<T>(value: T | undefined, label: string, id: string): T {
  if (!value) {
    throw new Error(`Missing ${label} '${id}' while building the projection view model`);
  }
  return value;
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id.localeCompare(b.id);
}

