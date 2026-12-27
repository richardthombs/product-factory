// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import type { ProductModelState } from "../projection/types.js";
import { isDeprecated } from "../domain/deprecation.js";

/** Whether an acceptance criterion is deprecated, itself or through the requirement or feature above it. */
function isDeprecatedCriterion(state: ProductModelState, id: string): boolean {
  return isDeprecated(state, "acceptance_criterion", id);
}
import type { LoadedEvent } from "../validation/types.js";
import type { RunStartedEvent, TestRunSource } from "./events.js";
import type { GitFacts } from "./gitFacts.js";
import type { TestEventProblem, TestEventsRead } from "./reader.js";

/** A run with no run_finished event whose file has not changed for this long is treated as stopped. */
export const DEFAULT_INCOMPLETE_AFTER_MS = 30 * 60 * 1000;

/** The outcome of one TEST id in one run. */
export type RunOutcomeStatus = "passed" | "failed" | "skipped" | "incomplete" | "running";

/** A result that can be a test's last result. Skipped and running outcomes never replace one. */
export type TestResult = {
  status: "passed" | "failed" | "incomplete";
  /** When the result was produced: the last test_finished event, or the last test_started for an incomplete test. */
  finishedAt: string;
  runId: string;
  commit: string | null;
  branch: string | null;
  /** True when the run's working tree had uncommitted changes. */
  dirty: boolean;
  source: TestRunSource | null;
  durationMs: number;
  message: string | null;
  flaky: boolean;
  /** Operating system the run recorded, or null for runs recorded before platforms were. */
  platform: string | null;
  /** The framework the run recorded, or null for runs that recorded none. */
  framework: string | null;
  /** The configured source the run was imported from, or null for a local run. */
  importedFrom: string | null;
};

export type TestResultState = {
  testId: string;
  lastResult: TestResult | null;
  lastPassed: TestResult | null;
  /** When the current run of failures began, or null when the last result is not a failure. */
  failingSince: string | null;
  /** When the test started being skipped, if every run since its last result skipped it. */
  skippedSince: string | null;
  /** Set while a run that has not finished is still running the test. */
  running: { runId: string; startedAt: string } | null;
  /** True when the acceptance criterion changed after the commit the last result came from. */
  stale: boolean;
  /** Set when the scenario was invalidated after its last result, which then no longer counts until a new result arrives. */
  invalidated: Invalidation | null;
};

/** When a product change reworded a scenario or its acceptance criterion, making its earlier results stop counting. */
export type Invalidation = {
  at: string;
  /** The product event that made the change. */
  productEventId: string;
};

/**
 * Platform name for results from runs that recorded no platform, when no
 * platforms are declared. With declared platforms, such results count on
 * every declared platform instead.
 */
export const UNRECORDED_PLATFORM = "unrecorded";

/**
 * A test's results on one platform, worked out from that platform's runs
 * alone. Platform null is used only when no platforms are declared, for a test
 * with no results on any platform.
 */
export type PlatformResultState = TestResultState & {
  platform: string | null;
  /** True when the scenario is excluded from this platform: it does not apply there, and results reported there are ignored. */
  excluded: boolean;
};

/** Whether the acceptance criteria beneath a node have tests. The same on every platform. */
export type Coverage = "no_tests" | "partial_coverage" | "covered";

/**
 * A test's latest outcome on one platform. Only passed counts as a pass; not applicable does not count at all.
 * Needs re-run is a result that was invalidated after it happened.
 */
export type TestOutcome = "passed" | "failed" | "incomplete" | "skipped" | "needs_rerun" | "never_run" | "not_applicable";

/** All, some or none of the tests beneath a node passed on a platform, or none of them applies to it. */
export type PlatformStatus = "all_passed" | "some_passed" | "none_passed" | "not_applicable";

/** A node's tests on one platform, counted by their latest outcome there. */
export type PlatformTestStatus = {
  platform: string;
  status: PlatformStatus;
  /** Every test beneath the node that applies to this platform, whether or not it ran there. */
  total: number;
  passed: number;
  failed: number;
  incomplete: number;
  skipped: number;
  /** Tests whose last result was invalidated, because they or their acceptance criterion were reworded since. */
  needsRerun: number;
  neverRun: number;
  /** Tests beneath the node excluded from this platform. They are not in the total. */
  notApplicable: number;
};

/**
 * The test status of a node in the product tree. Never recorded: it is worked
 * out from the tests beneath the node, separately for each platform, and
 * platforms are never combined.
 */
export type NodeTestStatus = {
  coverage: Coverage;
  /** True when there are tests beneath the node but none has a result on any platform. Only without declared platforms. */
  neverRun: boolean;
  /** One entry for each platform the node is counted on. Empty when there are no tests beneath it, or none has run anywhere. */
  platforms: PlatformTestStatus[];
};

export type TestResultsProjection = {
  /** False when the test-events folder does not exist. */
  folderExists: boolean;
  runCount: number;
  /** Each recorded run in run id order, with the framework it recorded, or null when it recorded none. */
  runs: Array<{ runId: string; framework: string | null }>;
  problems: TestEventProblem[];
  /** Each test's results, one entry per platform. */
  tests: Map<string, PlatformResultState[]>;
  /** Results for TEST ids that are not in the product model. */
  orphans: Map<string, PlatformResultState[]>;
  /** The test status of every node in the product tree, by id: product, capabilities, features, requirements, acceptance criteria and tests. */
  testStatuses: Map<string, NodeTestStatus>;
  /** The test status of any set of acceptance criteria, such as those a deliverable delivers, leaving out deprecated ones. */
  testStatusOfAcceptanceCriteria: (acceptanceCriterionIds: string[]) => NodeTestStatus;
  /** Platforms declared in the configuration, in its order. Empty when none are declared. */
  declaredPlatforms: string[];
  /** Platforms that runs recorded, in display order, with UNRECORDED_PLATFORM for runs that recorded none. */
  recordedPlatforms: string[];
  /** Runs on platforms that are not declared. They count towards no result. Always 0 when none are declared. */
  ignoredRunCount: number;
};

export type ProjectTestResultsOptions = {
  read: TestEventsRead;
  state: ProductModelState;
  /** The validated product events the state was replayed from; used to find when each acceptance criterion last changed. */
  productEvents: LoadedEvent[];
  /** Repository root, for turning event file paths into Git paths. */
  repoRoot: string;
  /** Needed to detect stale results. Without it, no result is treated as stale. */
  git?: GitFacts;
  now?: Date;
  incompleteAfterMs?: number;
  /** Platforms declared in the configuration. Each gets its own result; runs on other platforms are ignored. */
  platforms?: string[];
};

type TestInRun = {
  started: number;
  startedAt: string | null;
  finished: Array<{ status: "passed" | "failed" | "skipped"; durationMs: number; message: string | null; flaky: boolean; at: string }>;
  /** Position of the latest event for this TEST id in the ordered event list. */
  order: number;
};

type RunInfo = {
  started: RunStartedEvent | null;
  finished: boolean;
  tests: Map<string, TestInRun>;
};

type RunOutcome = Omit<TestResult, "status"> & { status: RunOutcomeStatus; order: number };

/** linux, windows and macos first, then others by name, then unrecorded. */
export function sortPlatforms(platforms: Iterable<string>): string[] {
  const known = ["linux", "windows", "macos"];
  const rank = (platform: string) => (platform === UNRECORDED_PLATFORM ? 1000 : known.includes(platform) ? known.indexOf(platform) : 100);
  return [...new Set(platforms)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * Builds the current result of every test from test result events, in memory.
 * It never writes anything: test results are not product events and are not
 * part of product-model.
 *
 * Results are kept apart by platform and never combined. With declared
 * platforms, every test has a result on each of them, and runs on other
 * platforms are ignored. Without, a test has a result on each platform that
 * ran it, or one platform-less Never run if none has.
 */
export function projectTestResults(options: ProjectTestResultsOptions): TestResultsProjection {
  const { read, state } = options;
  const now = options.now ?? new Date();
  const incompleteAfterMs = options.incompleteAfterMs ?? DEFAULT_INCOMPLETE_AFTER_MS;
  const declared = [...new Set(options.platforms ?? [])];

  // 1. Gather each run's events by TEST id, and each scenario's invalidations.
  const runs = new Map<string, RunInfo>();
  const invalidations = new Map<string, InvalidationAt[]>();
  const invalidationFiles = new Set<string>();
  read.events.forEach(({ event }, order) => {
    if (event.type === "results_invalidated") {
      invalidationFiles.add(event.run_id);
      for (const testId of event.test_ids) {
        invalidations.set(testId, [...(invalidations.get(testId) ?? []), { order, at: event.occurred_at, productEventId: event.product_event_id }]);
      }
      return;
    }
    const run = runs.get(event.run_id) ?? { started: null, finished: false, tests: new Map<string, TestInRun>() };
    runs.set(event.run_id, run);

    switch (event.type) {
      case "run_started":
        run.started = event;
        return;
      case "run_finished":
        run.finished = true;
        return;
      case "test_started":
      case "test_finished": {
        const test = run.tests.get(event.test_id) ?? { started: 0, startedAt: null, finished: [], order };
        run.tests.set(event.test_id, test);
        test.order = order;
        if (event.type === "test_started") {
          test.started += 1;
          test.startedAt ??= event.occurred_at;
        } else {
          test.finished.push({
            status: event.status,
            durationMs: event.duration_ms,
            message: event.message ?? null,
            flaky: event.flaky ?? false,
            at: event.occurred_at,
          });
        }
        return;
      }
    }
  });

  // 2. Collapse each run's events for a TEST id into one outcome.
  const outcomesByTest = new Map<string, RunOutcome[]>();
  for (const [runId, run] of runs) {
    const runFile = read.runs.get(runId);
    const stopped = run.finished
      || (runFile !== undefined && now.getTime() - runFile.modifiedAt.getTime() >= incompleteAfterMs);

    for (const [testId, test] of run.tests) {
      const unfinished = test.started > test.finished.length;
      const anyFailed = test.finished.some((result) => result.status === "failed");
      const allSkipped = test.finished.length > 0 && test.finished.every((result) => result.status === "skipped");
      const status: RunOutcomeStatus = anyFailed
        ? "failed"
        : unfinished
          ? stopped ? "incomplete" : "running"
          : allSkipped ? "skipped" : "passed";

      const outcome: RunOutcome = {
        status,
        finishedAt: test.finished.at(-1)?.at ?? test.startedAt ?? run.started?.occurred_at ?? "",
        runId,
        commit: run.started?.commit ?? null,
        branch: run.started?.branch ?? null,
        dirty: run.started?.dirty ?? false,
        source: run.started?.source ?? null,
        durationMs: test.finished.reduce((total, result) => total + result.durationMs, 0),
        message: test.finished.find((result) => result.status === "failed")?.message
          ?? (status === "incomplete" ? "The test started but did not finish." : null),
        flaky: status === "passed" && test.finished.some((result) => result.flaky),
        platform: run.started?.platform?.os ?? null,
        framework: run.started?.framework ?? null,
        importedFrom: runFile?.importedFrom ?? null,
        order: test.order,
      };
      if (status === "running") {
        outcome.finishedAt = test.startedAt ?? outcome.finishedAt;
      }
      outcomesByTest.set(testId, [...(outcomesByTest.get(testId) ?? []), outcome]);
    }
  }

  // 3. Fold each test's outcomes, oldest first, into its state on each platform.
  const runPlatform = (run: RunInfo) => run.started?.platform?.os ?? null;
  const recordedPlatforms = sortPlatforms([...runs.values()].map((run) => runPlatform(run) ?? UNRECORDED_PLATFORM));
  const ignoredRunCount = declared.length === 0 ? 0 : [...runs.values()].filter((run) => {
    const platform = runPlatform(run);
    return platform !== null && !declared.includes(platform);
  }).length;

  const platformStates = (testId: string, outcomes: RunOutcome[], excludedPlatforms: string[] = []): PlatformResultState[] => {
    const sorted = [...outcomes].sort((a, b) => a.order - b.order);
    // An invalidation applies on every platform, whichever runs the results came from.
    const invalidated = invalidations.get(testId) ?? [];
    // A platform the scenario is excluded from has no result there: anything reported there is ignored.
    const stateOn = (platform: string, own: RunOutcome[]): PlatformResultState =>
      excludedPlatforms.includes(platform)
        ? { ...emptyState(testId), platform, excluded: true }
        : { ...foldOutcomes(testId, own, invalidated), platform, excluded: false };
    if (declared.length > 0) {
      // Runs that recorded no platform count on every declared platform; runs on others count nowhere.
      return declared.map((platform) => stateOn(platform, sorted.filter((outcome) => outcome.platform === null || outcome.platform === platform)));
    }
    const keyOf = (outcome: RunOutcome) => outcome.platform ?? UNRECORDED_PLATFORM;
    const keys = sortPlatforms(sorted.map(keyOf));
    if (keys.length === 0) {
      return [{ ...emptyState(testId), platform: null, excluded: false }];
    }
    return keys.map((platform) => stateOn(platform, sorted.filter((outcome) => keyOf(outcome) === platform)));
  };

  // 4. Results for every test in the model, flagged stale per platform, and for orphans.
  const acceptanceCriterionChange = latestAcceptanceCriterionChanges(options.productEvents, options.repoRoot);
  const tests = new Map<string, PlatformResultState[]>();
  for (const test of [...state.tests.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const results = platformStates(test.id, outcomesByTest.get(test.id) ?? [], test.excludedPlatforms);
    for (const result of results) {
      result.stale = isStale(result.lastResult, acceptanceCriterionChange.get(test.acceptanceCriterionId), options.git);
    }
    tests.set(test.id, results);
  }
  const orphans = new Map<string, PlatformResultState[]>();
  for (const testId of [...outcomesByTest.keys()].filter((id) => !state.tests.has(id)).sort()) {
    const results = platformStates(testId, outcomesByTest.get(testId)!).filter(hasAnyOutcome);
    if (results.length > 0) {
      orphans.set(testId, results);
    }
  }

  // 5. Count, for every node and platform, the tests beneath it and those whose latest outcome there is a pass.
  const outcomeOn = (testId: string, platform: string): TestOutcome => {
    if (state.tests.get(testId)?.excludedPlatforms?.includes(platform)) {
      return "not_applicable";
    }
    const result = tests.get(testId)?.find((entry) => entry.platform === platform);
    return result ? latestOutcome(result) : "never_run";
  };
  const platformsOf = (testIds: string[]): string[] => {
    if (declared.length > 0) {
      return declared;
    }
    const ran = testIds.flatMap((id) => (tests.get(id) ?? []).flatMap((entry) => (entry.platform !== null && (hasAnyOutcome(entry) || entry.excluded) ? [entry.platform] : [])));
    return sortPlatforms(ran);
  };
  const statusOf = (testIds: string[], coverage: Coverage): NodeTestStatus => {
    if (coverage === "no_tests" || testIds.length === 0) {
      return { coverage, neverRun: false, platforms: [] };
    }
    const platforms = platformsOf(testIds).map((platform) => countOn(platform, testIds.map((id) => outcomeOn(id, platform))));
    return { coverage, neverRun: platforms.length === 0, platforms };
  };

  // Deprecated requirements, acceptance criteria and tests, like deprecated features and capabilities,
  // no longer count towards the nodes above them. A deprecated node still shows the status of what is beneath it.
  const testIdsByAcceptanceCriterion = new Map<string, string[]>();
  for (const test of [...state.tests.values()].filter((candidate) => candidate.deprecatedReason === undefined).sort((a, b) => a.id.localeCompare(b.id))) {
    testIdsByAcceptanceCriterion.set(test.acceptanceCriterionId, [...(testIdsByAcceptanceCriterion.get(test.acceptanceCriterionId) ?? []), test.id]);
  }
  const testsOfAcceptanceCriterion = (id: string) => testIdsByAcceptanceCriterion.get(id) ?? [];
  const acceptanceCriteriaOfRequirement = (id: string) =>
    (state.requirements.get(id)?.acceptanceCriterionIds ?? []).filter((criterionId) => state.acceptanceCriteria.get(criterionId)?.deprecatedReason === undefined);
  const acceptanceCriteriaOfFeature = (id: string) =>
    (state.features.get(id)?.requirementIds ?? [])
      .filter((requirementId) => state.requirements.get(requirementId)?.deprecatedReason === undefined)
      .flatMap(acceptanceCriteriaOfRequirement);
  // Deprecated features and capabilities no longer count towards the nodes above them.
  const liveFeatures = (capabilityId: string) =>
    (state.capabilities.get(capabilityId)?.featureIds ?? []).filter((id) => state.features.get(id)?.status !== "deprecated");
  const liveCapabilities = [...state.capabilities.values()].filter((capability) => capability.status !== "deprecated").map((capability) => capability.id);
  const acceptanceCriteriaOfCapability = (id: string) => liveFeatures(id).flatMap(acceptanceCriteriaOfFeature);

  const coverageOf = (acceptanceCriterionIds: string[]): Coverage => {
    const tested = acceptanceCriterionIds.filter((id) => testsOfAcceptanceCriterion(id).length > 0).length;
    return tested === 0 ? "no_tests" : tested === acceptanceCriterionIds.length ? "covered" : "partial_coverage";
  };
  const statusOfAcceptanceCriteria = (acceptanceCriterionIds: string[]) =>
    statusOf(acceptanceCriterionIds.flatMap(testsOfAcceptanceCriterion), coverageOf(acceptanceCriterionIds));

  const testStatuses = new Map<string, NodeTestStatus>();
  for (const test of state.tests.values()) {
    testStatuses.set(test.id, statusOf([test.id], "covered"));
  }
  for (const acceptanceCriterion of state.acceptanceCriteria.values()) {
    testStatuses.set(acceptanceCriterion.id, statusOfAcceptanceCriteria([acceptanceCriterion.id]));
  }
  for (const requirement of state.requirements.values()) {
    testStatuses.set(requirement.id, statusOfAcceptanceCriteria(acceptanceCriteriaOfRequirement(requirement.id)));
  }
  for (const feature of state.features.values()) {
    testStatuses.set(feature.id, statusOfAcceptanceCriteria(acceptanceCriteriaOfFeature(feature.id)));
  }
  for (const capability of state.capabilities.values()) {
    testStatuses.set(capability.id, statusOfAcceptanceCriteria(acceptanceCriteriaOfCapability(capability.id)));
  }
  testStatuses.set(state.product.id, statusOfAcceptanceCriteria(liveCapabilities.flatMap(acceptanceCriteriaOfCapability)));

  return {
    folderExists: read.folderExists,
    runCount: [...read.runs.keys()].filter((runId) => !invalidationFiles.has(runId)).length,
    runs: [...read.runs.keys()]
      .filter((runId) => !invalidationFiles.has(runId))
      .sort((a, b) => a.localeCompare(b))
      .map((runId) => ({ runId, framework: runs.get(runId)?.started?.framework ?? null })),
    problems: read.problems,
    tests,
    orphans,
    testStatuses,
    // Deprecated criteria count towards nothing, as in the product tree.
    testStatusOfAcceptanceCriteria: (acceptanceCriterionIds) =>
      statusOfAcceptanceCriteria(acceptanceCriterionIds.filter((id) => state.acceptanceCriteria.has(id) && !isDeprecatedCriterion(state, id))),
    declaredPlatforms: declared,
    recordedPlatforms,
    ignoredRunCount,
  };
}

/**
 * A test's latest outcome on a platform. A skip after a result means the test
 * no longer counts as passed; a run still in progress leaves the previous outcome.
 */
export function latestOutcome(result: TestResultState): TestOutcome {
  if (result.skippedSince !== null) {
    return "skipped";
  }
  if (result.lastResult !== null && result.invalidated !== null) {
    return "needs_rerun";
  }
  return result.lastResult?.status ?? "never_run";
}

function countOn(platform: string, outcomes: TestOutcome[]): PlatformTestStatus {
  const count = (outcome: TestOutcome) => outcomes.filter((candidate) => candidate === outcome).length;
  const passed = count("passed");
  const notApplicable = count("not_applicable");
  const total = outcomes.length - notApplicable;
  return {
    platform,
    status: total === 0 ? "not_applicable" : passed === total ? "all_passed" : passed > 0 ? "some_passed" : "none_passed",
    total,
    passed,
    failed: count("failed"),
    incomplete: count("incomplete"),
    skipped: count("skipped"),
    needsRerun: count("needs_rerun"),
    neverRun: count("never_run"),
    notApplicable,
  };
}

function emptyState(testId: string): TestResultState {
  return { testId, lastResult: null, lastPassed: null, failingSince: null, skippedSince: null, running: null, stale: false, invalidated: null };
}

type InvalidationAt = Invalidation & { order: number };

export function hasAnyOutcome(result: TestResultState): boolean {
  return result.lastResult !== null || result.skippedSince !== null || result.running !== null;
}

function foldOutcomes(testId: string, outcomes: RunOutcome[], invalidations: InvalidationAt[] = []): TestResultState {
  const state = emptyState(testId);
  const events: Array<RunOutcome | (InvalidationAt & { status: "invalidated" })> = [
    ...outcomes,
    ...invalidations.map((invalidation) => ({ ...invalidation, status: "invalidated" as const })),
  ].sort((a, b) => a.order - b.order);
  for (const item of events) {
    if (item.status === "invalidated") {
      // Earlier results stop counting until the next pass, failure or incomplete result.
      state.invalidated = { at: item.at, productEventId: item.productEventId };
      continue;
    }
    const { order: _order, ...outcome } = item;
    switch (outcome.status) {
      case "skipped":
        // A skip never replaces a pass or failure; it is shown alongside it.
        state.skippedSince ??= outcome.finishedAt;
        break;
      case "running":
        state.running = { runId: outcome.runId, startedAt: outcome.finishedAt };
        break;
      case "passed":
      case "failed":
      case "incomplete": {
        const result: TestResult = { ...outcome, status: outcome.status };
        state.lastResult = result;
        state.skippedSince = null;
        state.running = null;
        state.invalidated = null;
        if (result.status === "passed") {
          state.lastPassed = result;
          state.failingSince = null;
        } else {
          state.failingSince ??= result.finishedAt;
        }
        break;
      }
    }
  }
  return state;
}

/** For each acceptance criterion, the repository-relative path of the event that last set its text. */
export function latestAcceptanceCriterionChanges(events: LoadedEvent[], repoRoot: string): Map<string, string> {
  const changes = new Map<string, string>();
  for (const { event, path: eventPath } of events) {
    if (event.type === "AcceptanceCriterionAdded" || event.type === "AcceptanceCriterionChanged") {
      changes.set(event.payload.acceptance_criterion_id, path.relative(repoRoot, eventPath).replaceAll("\\", "/"));
    }
  }
  return changes;
}

function isStale(result: TestResult | null, acceptanceCriterionEventPath: string | undefined, git: GitFacts | undefined): boolean {
  if (!result || !result.commit || !acceptanceCriterionEventPath || !git) {
    return false;
  }
  // Unknown commit (for example after a shallow clone): we cannot tell, so do not claim it is stale.
  return git.hasFileAtCommit(result.commit, acceptanceCriterionEventPath) === false;
}
