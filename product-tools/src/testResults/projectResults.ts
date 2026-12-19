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
export type PlatformResultState = TestResultState & { platform: string | null };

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

/** Whether the acceptance criteria beneath a node have tests. The same on every platform. */
export type Coverage = "no_tests" | "partial_coverage" | "covered";

/** What the tests beneath a node last did on one platform, ignoring coverage. Worst first. */
export const RESULT_ORDER = ["failed", "incomplete", "never_run", "passed"] as const;
export type ResultStatus = (typeof RESULT_ORDER)[number];

/** Labels carried up from any test beneath a node, on one platform. */
export type TestStatusLabels = {
  /** A result came from a commit before its acceptance criterion last changed. */
  stale: boolean;
  /** A test passed only after a retry. */
  flaky: boolean;
  /** Recent runs skipped a test. */
  skipped: boolean;
  /** A run that has not finished is running a test. */
  running: boolean;
};

/** A node's test status on one platform. Platforms are never combined. */
export type PlatformTestStatus = TestStatusLabels & {
  /** The declared platform; when none are declared, a platform that produced results, or null for tests that have none. */
  platform: string | null;
  /** The worst result of the tests beneath the node on this platform. */
  result: ResultStatus;
  /** The result combined with coverage: Failed, Incomplete, Partial coverage, Never run or Passed. */
  status: TestStatus;
};

export type NodeTestStatus = {
  coverage: Coverage;
  /** One entry for each platform the node has results for. Empty when there are no tests beneath it. */
  platforms: PlatformTestStatus[];
};

/** How many acceptance criteria beneath a node have each test status. Never a percentage. */
export type TestStatusCounts = Record<AcceptanceCriterionTestStatus, number>;

export type PlatformTestStatusCounts = { platform: string | null; counts: TestStatusCounts };

export type TestResultsProjection = {
  /** False when the test-events folder does not exist. */
  folderExists: boolean;
  runCount: number;
  problems: TestEventProblem[];
  /** Each test's results, one entry per platform. */
  tests: Map<string, PlatformResultState[]>;
  /** Results for TEST ids that are not in the product model. */
  orphans: Map<string, PlatformResultState[]>;
  /** The test status of every node in the product tree, by id: product, capabilities, features, requirements, acceptance criteria and tests. */
  testStatuses: Map<string, NodeTestStatus>;
  /** For the product, capabilities, features and requirements: their acceptance criteria counted by test status, per platform. */
  testStatusCounts: Map<string, PlatformTestStatusCounts[]>;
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

  // 3. Fold each test's outcomes, oldest first, into its state on each platform.
  const runPlatform = (run: RunInfo) => run.started?.platform?.os ?? null;
  const recordedPlatforms = sortPlatforms([...runs.values()].map((run) => runPlatform(run) ?? UNRECORDED_PLATFORM));
  const ignoredRunCount = declared.length === 0 ? 0 : [...runs.values()].filter((run) => {
    const platform = runPlatform(run);
    return platform !== null && !declared.includes(platform);
  }).length;

  const platformStates = (testId: string, outcomes: RunOutcome[]): PlatformResultState[] => {
    const sorted = [...outcomes].sort((a, b) => a.order - b.order);
    if (declared.length > 0) {
      // Runs that recorded no platform count on every declared platform; runs on others count nowhere.
      return declared.map((platform) => ({
        ...foldOutcomes(testId, sorted.filter((outcome) => outcome.platform === null || outcome.platform === platform)),
        platform,
      }));
    }
    const keyOf = (outcome: RunOutcome) => outcome.platform ?? UNRECORDED_PLATFORM;
    const keys = sortPlatforms(sorted.map(keyOf));
    if (keys.length === 0) {
      return [{ ...emptyState(testId), platform: null }];
    }
    return keys.map((platform) => ({ ...foldOutcomes(testId, sorted.filter((outcome) => keyOf(outcome) === platform)), platform }));
  };

  // 4. Results for every test in the model, flagged stale per platform, and for orphans.
  const acceptanceCriterionChange = latestAcceptanceCriterionChanges(options.productEvents, options.repoRoot);
  const tests = new Map<string, PlatformResultState[]>();
  for (const test of [...state.tests.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const results = platformStates(test.id, outcomesByTest.get(test.id) ?? []);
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

  // 5. Give every node a test status per platform: a test's comes from its results; every other node rolls up its children's, platform by platform.
  const keyOrder = (keys: Array<string | null>): Array<string | null> => {
    const named = keys.filter((key): key is string => key !== null);
    const ordered = declared.length > 0 ? declared.filter((platform) => named.includes(platform)) : sortPlatforms(named);
    return keys.includes(null) ? [...ordered, null] : ordered;
  };
  const testStatuses = new Map<string, NodeTestStatus>();
  const testStatusCounts = new Map<string, PlatformTestStatusCounts[]>();

  const testIdsByAcceptanceCriterion = new Map<string, string[]>();
  for (const test of state.tests.values()) {
    testStatuses.set(test.id, testNodeStatus(tests.get(test.id) ?? []));
    testIdsByAcceptanceCriterion.set(test.acceptanceCriterionId, [...(testIdsByAcceptanceCriterion.get(test.acceptanceCriterionId) ?? []), test.id]);
  }

  const statusesOf = (ids: string[]) => ids.map((id) => testStatuses.get(id)).filter((status): status is NodeTestStatus => status !== undefined);
  for (const acceptanceCriterion of state.acceptanceCriteria.values()) {
    const testIds = testIdsByAcceptanceCriterion.get(acceptanceCriterion.id) ?? [];
    testStatuses.set(acceptanceCriterion.id, rollUp(statusesOf(testIds), keyOrder));
  }

  const countFor = (nodeId: string, acceptanceCriterionIds: string[]) =>
    countByPlatform(testStatuses.get(nodeId)!, statusesOf(acceptanceCriterionIds));
  const acceptanceCriteriaOfRequirement = (id: string) => state.requirements.get(id)?.acceptanceCriterionIds ?? [];

  for (const requirement of state.requirements.values()) {
    testStatuses.set(requirement.id, rollUp(statusesOf(requirement.acceptanceCriterionIds), keyOrder));
    testStatusCounts.set(requirement.id, countFor(requirement.id, requirement.acceptanceCriterionIds));
  }

  const acceptanceCriteriaOfFeature = (id: string) => (state.features.get(id)?.requirementIds ?? []).flatMap(acceptanceCriteriaOfRequirement);
  for (const feature of state.features.values()) {
    testStatuses.set(feature.id, rollUp(statusesOf(feature.requirementIds), keyOrder));
    testStatusCounts.set(feature.id, countFor(feature.id, acceptanceCriteriaOfFeature(feature.id)));
  }

  // Deprecated features and capabilities no longer count towards the nodes above them.
  const liveFeatures = (capabilityId: string) =>
    (state.capabilities.get(capabilityId)?.featureIds ?? []).filter((id) => state.features.get(id)?.status !== "deprecated");
  const liveCapabilities = [...state.capabilities.values()].filter((capability) => capability.status !== "deprecated");

  for (const capability of state.capabilities.values()) {
    testStatuses.set(capability.id, rollUp(statusesOf(liveFeatures(capability.id)), keyOrder));
    testStatusCounts.set(capability.id, countFor(capability.id, liveFeatures(capability.id).flatMap(acceptanceCriteriaOfFeature)));
  }

  testStatuses.set(state.product.id, rollUp(statusesOf(liveCapabilities.map((capability) => capability.id)), keyOrder));
  testStatusCounts.set(
    state.product.id,
    countFor(state.product.id, liveCapabilities.flatMap((capability) => liveFeatures(capability.id)).flatMap(acceptanceCriteriaOfFeature)),
  );

  return {
    folderExists: read.folderExists,
    runCount: read.runs.size,
    problems: read.problems,
    tests,
    orphans,
    testStatuses,
    testStatusCounts,
    declaredPlatforms: declared,
    recordedPlatforms,
    ignoredRunCount,
  };
}

function emptyState(testId: string): TestResultState {
  return { testId, lastResult: null, lastPassed: null, failingSince: null, skippedSince: null, running: null, stale: false };
}

function hasAnyOutcome(result: TestResultState): boolean {
  return result.lastResult !== null || result.skippedSince !== null || result.running !== null;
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

/** A test is always covered; on each platform its result is its last result, or never run. */
function testNodeStatus(results: PlatformResultState[]): NodeTestStatus {
  return {
    coverage: "covered",
    platforms: results.map((result) => {
      const status = result.lastResult?.status ?? "never_run";
      return {
        platform: result.platform,
        result: status,
        status,
        stale: result.stale,
        flaky: result.lastResult?.flaky ?? false,
        skipped: result.skippedSince !== null,
        running: result.running !== null,
      };
    }),
  };
}

/**
 * Rolls children up platform by platform: on each platform, the worst result
 * among the children that have one, with every label any of them carries.
 * Coverage is the same on every platform: No tests when no child has a test,
 * Partial coverage when some do.
 */
function rollUp(children: NodeTestStatus[], keyOrder: (keys: Array<string | null>) => Array<string | null>): NodeTestStatus {
  const coverage: Coverage = children.every((child) => child.coverage === "no_tests")
    ? "no_tests"
    : children.every((child) => child.coverage === "covered") ? "covered" : "partial_coverage";
  if (coverage === "no_tests") {
    return { coverage, platforms: [] };
  }

  const keys = keyOrder([...new Set(children.flatMap((child) => child.platforms.map((platform) => platform.platform)))]);
  return {
    coverage,
    platforms: keys.map((key) => {
      const entries = children.flatMap((child) => child.platforms.filter((platform) => platform.platform === key));
      const result = RESULT_ORDER.find((candidate) => entries.some((entry) => entry.result === candidate)) ?? "never_run";
      return {
        platform: key,
        result,
        status: result === "failed" || result === "incomplete" ? result : coverage === "partial_coverage" ? "partial_coverage" : result,
        stale: entries.some((entry) => entry.stale),
        flaky: entries.some((entry) => entry.flaky),
        skipped: entries.some((entry) => entry.skipped),
        running: entries.some((entry) => entry.running),
      };
    }),
  };
}

/** Counts acceptance criteria by test status on each of the node's platforms. Criteria without tests count as No tests on every one. */
function countByPlatform(node: NodeTestStatus, acceptanceCriteria: NodeTestStatus[]): PlatformTestStatusCounts[] {
  const empty = () => Object.fromEntries(ACCEPTANCE_CRITERION_TEST_STATUSES.map((status) => [status, 0])) as TestStatusCounts;
  const keys = node.platforms.length > 0 ? node.platforms.map((platform) => platform.platform) : [null];
  return keys.map((key) => {
    const counts = empty();
    for (const criterion of acceptanceCriteria) {
      if (criterion.coverage === "no_tests") {
        counts.no_tests += 1;
        continue;
      }
      const entry = criterion.platforms.find((platform) => platform.platform === key);
      if (entry) {
        counts[entry.result] += 1;
      }
    }
    return { platform: key, counts };
  });
}
