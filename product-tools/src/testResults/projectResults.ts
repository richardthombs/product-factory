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

export type AcceptanceCriterionResultStatus = "passing" | "failing" | "not_verified" | "no_test";

export type AcceptanceCriterionRollup = {
  status: AcceptanceCriterionResultStatus;
  /** A passing acceptance criterion with at least one flaky test result. */
  flaky: boolean;
  /** At least one of its tests' results is stale. */
  stale: boolean;
};

/** How many acceptance criteria are in each state, for a requirement or feature. Never a percentage. */
export type ResultCounts = {
  passing: number;
  failing: number;
  notVerified: number;
  noTest: number;
};

/** Whether a feature is verified: recorded as implemented, with every acceptance criterion passing. */
export type FeatureVerification = {
  verified: boolean;
  /** A verified feature with at least one flaky passing result. */
  flaky: boolean;
};

export type TestResultsProjection = {
  /** False when the test-events folder does not exist. */
  folderExists: boolean;
  runCount: number;
  problems: TestEventProblem[];
  /** One entry for every test in the product model. */
  tests: Map<string, TestResultState>;
  /** Results for TEST ids that are not in the product model. */
  orphans: Map<string, TestResultState>;
  acceptanceCriteria: Map<string, AcceptanceCriterionRollup>;
  requirements: Map<string, ResultCounts>;
  features: Map<string, ResultCounts>;
  featureVerification: Map<string, FeatureVerification>;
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
        order: test.order,
      };
      if (status === "running") {
        outcome.finishedAt = test.startedAt ?? outcome.finishedAt;
      }
      outcomesByTest.set(testId, [...(outcomesByTest.get(testId) ?? []), outcome]);
    }
  }

  // 3. Fold each test's outcomes, oldest first, into its current state.
  const allStates = new Map<string, TestResultState>();
  for (const [testId, outcomes] of outcomesByTest) {
    allStates.set(testId, foldOutcomes(testId, outcomes.sort((a, b) => a.order - b.order)));
  }

  // 4. Split model tests from orphans, and flag stale results.
  const acceptanceCriterionChange = latestAcceptanceCriterionChanges(options.productEvents, options.repoRoot);
  const tests = new Map<string, TestResultState>();
  for (const test of [...state.tests.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const result = allStates.get(test.id) ?? emptyState(test.id);
    result.stale = isStale(result.lastResult, acceptanceCriterionChange.get(test.acceptanceCriterionId), options.git);
    tests.set(test.id, result);
  }
  const orphans = new Map([...allStates].filter(([testId]) => !state.tests.has(testId)).sort(([a], [b]) => a.localeCompare(b)));

  // 5. Roll up to acceptance criteria, requirements and features.
  const testsByAcceptanceCriterion = new Map<string, TestResultState[]>();
  for (const test of state.tests.values()) {
    const list = testsByAcceptanceCriterion.get(test.acceptanceCriterionId) ?? [];
    list.push(tests.get(test.id) ?? emptyState(test.id));
    testsByAcceptanceCriterion.set(test.acceptanceCriterionId, list);
  }

  const acceptanceCriteria = new Map<string, AcceptanceCriterionRollup>();
  for (const acceptanceCriterion of state.acceptanceCriteria.values()) {
    acceptanceCriteria.set(acceptanceCriterion.id, rollUpAcceptanceCriterion(testsByAcceptanceCriterion.get(acceptanceCriterion.id) ?? []));
  }

  const requirements = new Map<string, ResultCounts>();
  for (const requirement of state.requirements.values()) {
    requirements.set(requirement.id, countAcceptanceCriteria(requirement.acceptanceCriterionIds.map((id) => acceptanceCriteria.get(id))));
  }

  const features = new Map<string, ResultCounts>();
  const featureVerification = new Map<string, FeatureVerification>();
  for (const feature of state.features.values()) {
    const acceptanceCriterionIds = feature.requirementIds.flatMap((id) => state.requirements.get(id)?.acceptanceCriterionIds ?? []);
    const rollups = acceptanceCriterionIds.map((id) => acceptanceCriteria.get(id));
    features.set(feature.id, countAcceptanceCriteria(rollups));

    // Only a feature recorded as implemented can be verified; evolving features have work under way.
    const verified = feature.status === "implemented"
      && rollups.length > 0
      && rollups.every((rollup) => rollup?.status === "passing");
    featureVerification.set(feature.id, { verified, flaky: verified && rollups.some((rollup) => rollup?.flaky) });
  }

  return {
    folderExists: read.folderExists,
    runCount: read.runs.size,
    problems: read.problems,
    tests,
    orphans,
    acceptanceCriteria,
    requirements,
    features,
    featureVerification,
  };
}

function emptyState(testId: string): TestResultState {
  return { testId, lastResult: null, lastPassed: null, failingSince: null, skippedSince: null, running: null, stale: false };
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

function rollUpAcceptanceCriterion(tests: TestResultState[]): AcceptanceCriterionRollup {
  const stale = tests.some((test) => test.stale);
  if (tests.length === 0) {
    return { status: "no_test", flaky: false, stale: false };
  }
  if (tests.some((test) => test.lastResult?.status === "failed" || test.lastResult?.status === "incomplete")) {
    return { status: "failing", flaky: false, stale };
  }
  if (tests.some((test) => test.lastResult === null || test.stale)) {
    return { status: "not_verified", flaky: false, stale };
  }
  return { status: "passing", flaky: tests.some((test) => test.lastResult?.flaky), stale };
}

function countAcceptanceCriteria(rollups: Array<AcceptanceCriterionRollup | undefined>): ResultCounts {
  const counts: ResultCounts = { passing: 0, failing: 0, notVerified: 0, noTest: 0 };
  for (const rollup of rollups) {
    switch (rollup?.status ?? "no_test") {
      case "passing":
        counts.passing += 1;
        break;
      case "failing":
        counts.failing += 1;
        break;
      case "not_verified":
        counts.notVerified += 1;
        break;
      case "no_test":
        counts.noTest += 1;
        break;
    }
  }
  return counts;
}
