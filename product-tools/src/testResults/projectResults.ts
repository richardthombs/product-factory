import path from "node:path";
import type { ProductModelState } from "../projection/types.js";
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
  /** The configured source the run was imported from, or null for a local run. */
  importedFrom: string | null;
};

/** Platform name used when no run recorded a platform. */
export const UNKNOWN_PLATFORM = "unknown";

/** A test's results on one platform. */
export type PlatformResultState = Omit<TestResultState, "testId" | "platforms"> & { platform: string };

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
  /** True when the acceptance criterion changed after the commit a platform's last result came from. */
  stale: boolean;
  /**
   * The test's results on each platform it has any outcome on. The fields
   * above combine them: the last result is the worst platform's.
   */
  platforms: PlatformResultState[];
};

/**
 * The test status of a node in the product tree. Never recorded: it is worked
 * out from the tests beneath the node.
 * - No tests: exactly zero tests beneath the node.
 * - Partial coverage: some tests beneath it, but at least one acceptance criterion has none.
 *   Acceptance criteria themselves are never partially covered.
 */
export const TEST_STATUSES = ["failed", "incomplete", "partial_coverage", "no_tests", "never_run", "passed"] as const;
export type TestStatus = (typeof TEST_STATUSES)[number];

/** Worst first: a node with tests beneath it takes the worst of these among its children. */
export const ROLL_UP_ORDER: readonly TestStatus[] = ["failed", "incomplete", "partial_coverage", "never_run", "passed"];

/** The statuses an acceptance criterion can have, so the ones its ancestors count it by. */
export type AcceptanceCriterionTestStatus = Exclude<TestStatus, "partial_coverage">;
export const ACCEPTANCE_CRITERION_TEST_STATUSES: readonly AcceptanceCriterionTestStatus[] = ["failed", "incomplete", "no_tests", "never_run", "passed"];

/** Labels carried up from any test beneath a node. */
export type TestStatusLabels = {
  /** A result came from a commit before its acceptance criterion last changed. */
  stale: boolean;
  /** A test passed only after a retry. */
  flaky: boolean;
  /** Recent runs skipped a test. */
  skipped: boolean;
  /** A run that has not finished is running a test. */
  running: boolean;
  /** Platforms on which recent runs skipped a test. */
  skippedOn: string[];
  /** Expected platforms that a test with results elsewhere has no result from. */
  notRunOn: string[];
};

export type NodeTestStatus = { status: TestStatus } & TestStatusLabels;

/** How many acceptance criteria beneath a node have each test status. Never a percentage. */
export type TestStatusCounts = Record<AcceptanceCriterionTestStatus, number>;

export type TestResultsProjection = {
  /** False when the test-events folder does not exist. */
  folderExists: boolean;
  runCount: number;
  problems: TestEventProblem[];
  /** Result details for every test in the product model. */
  tests: Map<string, TestResultState>;
  /** Results for TEST ids that are not in the product model. */
  orphans: Map<string, TestResultState>;
  /** The test status of every node in the product tree, by id: product, capabilities, features, requirements, acceptance criteria and tests. */
  testStatuses: Map<string, NodeTestStatus>;
  /** For the product, capabilities, features and requirements: their acceptance criteria counted by test status. */
  testStatusCounts: Map<string, TestStatusCounts>;
  /** Operating systems that runs recorded, in display order. Empty when no run recorded one. */
  platforms: string[];
  /** Platforms results are expected from, from the configuration. */
  expectedPlatforms: string[];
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
  /** Platforms results are expected from; tests with results elsewhere but none from one of these are labelled Not run on it. */
  expectedPlatforms?: string[];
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

/** linux, windows and macos first, then others by name, then unknown. */
export function sortPlatforms(platforms: Iterable<string>): string[] {
  const known = ["linux", "windows", "macos"];
  const rank = (platform: string) => (platform === UNKNOWN_PLATFORM ? 1000 : known.includes(platform) ? known.indexOf(platform) : 100);
  return [...new Set(platforms)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * Builds the current result of every test from test result events, in memory.
 * It never writes anything: test results are not product events and are not
 * part of product-model.
 */
export function projectTestResults(options: ProjectTestResultsOptions): TestResultsProjection {
  const { read, state } = options;
  const now = options.now ?? new Date();
  const incompleteAfterMs = options.incompleteAfterMs ?? DEFAULT_INCOMPLETE_AFTER_MS;

  // 1. Gather each run's events by TEST id.
  const runs = new Map<string, RunInfo>();
  read.events.forEach(({ event }, order) => {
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
        importedFrom: runFile?.importedFrom ?? null,
        order: test.order,
      };
      if (status === "running") {
        outcome.finishedAt = test.startedAt ?? outcome.finishedAt;
      }
      outcomesByTest.set(testId, [...(outcomesByTest.get(testId) ?? []), outcome]);
    }
  }

  // 3. Fold each test's outcomes, oldest first, into its state on each platform, then combine them.
  //    Outcomes from runs that recorded no platform count on every platform that runs recorded.
  const platforms = sortPlatforms([...runs.values()].flatMap((run) => (run.started?.platform ? [run.started.platform.os] : [])));
  const foldPlatforms = platforms.length > 0 ? platforms : [UNKNOWN_PLATFORM];
  const allStates = new Map<string, TestResultState>();
  for (const [testId, outcomes] of outcomesByTest) {
    outcomes.sort((a, b) => a.order - b.order);
    const perPlatform = foldPlatforms.flatMap((platform) => {
      const own = outcomes.filter((outcome) => outcome.platform === null || outcome.platform === platform);
      return own.length > 0 ? [{ ...withoutIdentity(foldOutcomes(testId, own)), platform }] : [];
    });
    allStates.set(testId, combinePlatforms(testId, perPlatform));
  }

  // 4. Split model tests from orphans, and flag stale results.
  const acceptanceCriterionChange = latestAcceptanceCriterionChanges(options.productEvents, options.repoRoot);
  const tests = new Map<string, TestResultState>();
  for (const test of [...state.tests.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const result = allStates.get(test.id) ?? emptyState(test.id);
    for (const platform of result.platforms) {
      platform.stale = isStale(platform.lastResult, acceptanceCriterionChange.get(test.acceptanceCriterionId), options.git);
    }
    result.stale = result.platforms.some((platform) => platform.stale);
    tests.set(test.id, result);
  }
  const orphans = new Map([...allStates].filter(([testId]) => !state.tests.has(testId)).sort(([a], [b]) => a.localeCompare(b)));

  // 5. Give every node a test status: a test's comes from its last result; every other node takes the worst of its children's.
  const testStatuses = new Map<string, NodeTestStatus>();
  const testStatusCounts = new Map<string, TestStatusCounts>();

  const testIdsByAcceptanceCriterion = new Map<string, string[]>();
  const expectedPlatforms = sortPlatforms(options.expectedPlatforms ?? []);
  for (const test of state.tests.values()) {
    testStatuses.set(test.id, testNodeStatus(tests.get(test.id) ?? emptyState(test.id), expectedPlatforms));
    testIdsByAcceptanceCriterion.set(test.acceptanceCriterionId, [...(testIdsByAcceptanceCriterion.get(test.acceptanceCriterionId) ?? []), test.id]);
  }

  for (const acceptanceCriterion of state.acceptanceCriteria.values()) {
    const testIds = testIdsByAcceptanceCriterion.get(acceptanceCriterion.id) ?? [];
    testStatuses.set(acceptanceCriterion.id, rollUp(testIds.map((id) => testStatuses.get(id))));
  }

  const countFor = (acceptanceCriterionIds: string[]) => countByStatus(acceptanceCriterionIds.map((id) => testStatuses.get(id)));
  const acceptanceCriteriaOfRequirement = (id: string) => state.requirements.get(id)?.acceptanceCriterionIds ?? [];

  for (const requirement of state.requirements.values()) {
    testStatuses.set(requirement.id, rollUp(requirement.acceptanceCriterionIds.map((id) => testStatuses.get(id))));
    testStatusCounts.set(requirement.id, countFor(requirement.acceptanceCriterionIds));
  }

  const acceptanceCriteriaOfFeature = (id: string) => (state.features.get(id)?.requirementIds ?? []).flatMap(acceptanceCriteriaOfRequirement);
  for (const feature of state.features.values()) {
    testStatuses.set(feature.id, rollUp(feature.requirementIds.map((id) => testStatuses.get(id))));
    testStatusCounts.set(feature.id, countFor(acceptanceCriteriaOfFeature(feature.id)));
  }

  // Deprecated features and capabilities no longer count towards the nodes above them.
  const liveFeatures = (capabilityId: string) =>
    (state.capabilities.get(capabilityId)?.featureIds ?? []).filter((id) => state.features.get(id)?.status !== "deprecated");
  const liveCapabilities = [...state.capabilities.values()].filter((capability) => capability.status !== "deprecated");

  for (const capability of state.capabilities.values()) {
    testStatuses.set(capability.id, rollUp(liveFeatures(capability.id).map((id) => testStatuses.get(id))));
    testStatusCounts.set(capability.id, countFor(liveFeatures(capability.id).flatMap(acceptanceCriteriaOfFeature)));
  }

  testStatuses.set(state.product.id, rollUp(liveCapabilities.map((capability) => testStatuses.get(capability.id))));
  testStatusCounts.set(
    state.product.id,
    countFor(liveCapabilities.flatMap((capability) => liveFeatures(capability.id)).flatMap(acceptanceCriteriaOfFeature)),
  );

  return {
    folderExists: read.folderExists,
    runCount: read.runs.size,
    problems: read.problems,
    tests,
    orphans,
    testStatuses,
    testStatusCounts,
    platforms,
    expectedPlatforms,
  };
}

function emptyState(testId: string): TestResultState {
  return { testId, lastResult: null, lastPassed: null, failingSince: null, skippedSince: null, running: null, stale: false, platforms: [] };
}

function withoutIdentity({ testId: _testId, platforms: _platforms, ...rest }: TestResultState): Omit<TestResultState, "testId" | "platforms"> {
  return rest;
}

const SEVERITY: Record<TestResult["status"], number> = { failed: 0, incomplete: 1, passed: 2 };

/**
 * Combines a test's results on each platform. The last result is the worst of
 * the platforms' last results, the most recent among equally bad ones, so a
 * failure on one platform is never hidden by a later pass on another.
 */
function combinePlatforms(testId: string, platforms: PlatformResultState[]): TestResultState {
  const combined = emptyState(testId);
  combined.platforms = platforms;

  let worst: PlatformResultState | undefined;
  for (const platform of platforms) {
    if (!platform.lastResult) {
      continue;
    }
    if (
      !worst
      || SEVERITY[platform.lastResult.status] < SEVERITY[worst.lastResult!.status]
      || (SEVERITY[platform.lastResult.status] === SEVERITY[worst.lastResult!.status] && platform.lastResult.finishedAt > worst.lastResult!.finishedAt)
    ) {
      worst = platform;
    }
  }

  combined.lastResult = worst?.lastResult ?? null;
  combined.failingSince = worst?.failingSince ?? null;
  combined.lastPassed = platforms
    .map((platform) => platform.lastPassed)
    .filter((result): result is TestResult => result !== null)
    .reduce<TestResult | null>((latest, result) => (!latest || result.finishedAt > latest.finishedAt ? result : latest), null);
  const skippedSince = platforms.map((platform) => platform.skippedSince).filter((since): since is string => since !== null).sort();
  combined.skippedSince = skippedSince[0] ?? null;
  combined.running = platforms.find((platform) => platform.running)?.running ?? null;
  return combined;
}

function foldOutcomes(testId: string, outcomes: RunOutcome[]): TestResultState {
  const state = emptyState(testId);
  for (const { order: _order, ...outcome } of outcomes) {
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
function latestAcceptanceCriterionChanges(events: LoadedEvent[], repoRoot: string): Map<string, string> {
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
  const folder = acceptanceCriterionEventPath.split("/")[0];
  const files = git.filesAtCommit(result.commit, folder);
  // Unknown commit (for example after a shallow clone): we cannot tell, so do not claim it is stale.
  return files !== null && !files.has(acceptanceCriterionEventPath);
}

/** A test's own status comes from its last result; a test with no result has never run. */
function testNodeStatus(test: TestResultState, expectedPlatforms: string[]): NodeTestStatus {
  const hasOutcome = new Set(test.platforms.map((platform) => platform.platform));
  return {
    status: test.lastResult?.status ?? "never_run",
    stale: test.stale,
    flaky: test.lastResult?.flaky ?? false,
    skipped: test.skippedSince !== null,
    running: test.running !== null,
    skippedOn: test.platforms.filter((platform) => platform.skippedSince !== null).map((platform) => platform.platform),
    // A test with no outcome anywhere is already Never run; naming every platform would add nothing.
    notRunOn: hasOutcome.size > 0 ? expectedPlatforms.filter((platform) => !hasOutcome.has(platform)) : [],
  };
}

/**
 * The worst status among the children, with every label any of them carries.
 * A node with no tests anywhere beneath it has No tests; otherwise a child with
 * no tests makes the node at best Partial coverage.
 */
function rollUp(children: Array<NodeTestStatus | undefined>): NodeTestStatus {
  const known = children.filter((child): child is NodeTestStatus => child !== undefined);
  if (known.every((child) => child.status === "no_tests")) {
    return { status: "no_tests", stale: false, flaky: false, skipped: false, running: false, skippedOn: [], notRunOn: [] };
  }
  const rank = (status: TestStatus) => ROLL_UP_ORDER.indexOf(status === "no_tests" ? "partial_coverage" : status);
  const worst = known.reduce((current, child) => (rank(child.status) < rank(current) ? child.status : current), known[0].status);
  return {
    status: worst === "no_tests" ? "partial_coverage" : worst,
    stale: known.some((child) => child.stale),
    flaky: known.some((child) => child.flaky),
    skipped: known.some((child) => child.skipped),
    running: known.some((child) => child.running),
    skippedOn: sortPlatforms(known.flatMap((child) => child.skippedOn)),
    notRunOn: sortPlatforms(known.flatMap((child) => child.notRunOn)),
  };
}

/** Counts acceptance criteria, which are never Partial coverage. */
function countByStatus(statuses: Array<NodeTestStatus | undefined>): TestStatusCounts {
  const counts = Object.fromEntries(ACCEPTANCE_CRITERION_TEST_STATUSES.map((status) => [status, 0])) as TestStatusCounts;
  for (const node of statuses) {
    const status = node?.status ?? "no_tests";
    counts[status === "partial_coverage" ? "no_tests" : status] += 1;
  }
  return counts;
}
