// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { workspaceAt } from "../config/workspace.js";
import { deprecationOf } from "../domain/deprecation.js";
import type { ProductModelState } from "../projection/types.js";
import type { EvidenceRun } from "../schemas/events.js";
import { createGitFacts } from "../testResults/gitFacts.js";
import { latestOutcome, projectTestResults, type TestOutcome, type TestResult } from "../testResults/projectResults.js";
import { readTestEvents } from "../testResults/reader.js";
import { repositoryRootForEvents } from "../util/repositoryRoot.js";
import type { LoadedEvent } from "../validation/types.js";

/** Something that stops a set of acceptance criteria counting as tested and passing. */
export type TestCheckProblem =
  | { kind: "no_tests"; acceptanceCriterionId: string }
  | { kind: "not_passing"; acceptanceCriterionId: string; testId: string; platform: string | null; result: Exclude<TestOutcome, "passed" | "not_applicable"> | "stale" };

export type TestCheckResult = {
  /** Empty when every criterion has test scenarios and every one passed, not stale, on every platform it counts on. */
  problems: TestCheckProblem[];
  /** The runs whose passing results were used, in the order first used. */
  runs: EvidenceRun[];
};

export type TestCheckOptions = {
  state: ProductModelState;
  /** The validated product events the state was replayed from, to find when each criterion last changed. */
  events: LoadedEvent[];
  eventsRoot: string;
  /** The test-events folder. Defaults to the configured one of the repository holding the events. */
  testEventsDir?: string;
  /** Declared platforms. Default to the configured ones. */
  platforms?: string[];
};

/**
 * Checks that the test results show every test scenario under the given
 * acceptance criteria passing, using the same projection of test-events/ the
 * review UI shows: every criterion that is not deprecated has at least one
 * scenario that is not deprecated, and every such scenario's latest result
 * passed, and is not stale, on every platform it counts on. Those are the
 * declared platforms when any are declared, otherwise every platform that has
 * run it. Local runs count as much as imported ones.
 */
export async function checkCriteriaTests(acceptanceCriterionIds: string[], options: TestCheckOptions): Promise<TestCheckResult> {
  const repoRoot = repositoryRootForEvents(options.eventsRoot);
  const workspace = workspaceAt(repoRoot);
  const read = await readTestEvents(options.testEventsDir ?? workspace.testEvents);
  const results = projectTestResults({
    read,
    state: options.state,
    productEvents: options.events,
    repoRoot,
    git: createGitFacts(repoRoot),
    platforms: options.platforms ?? workspace.config.testResults.platforms,
  });

  const problems: TestCheckProblem[] = [];
  const runs = new Map<string, EvidenceRun>();
  for (const criterionId of acceptanceCriterionIds) {
    // A criterion being removed has nothing left to test.
    if (deprecationOf(options.state, "acceptance_criterion", criterionId)) {
      continue;
    }
    const testIds = [...options.state.tests.values()]
      .filter((test) => test.acceptanceCriterionId === criterionId && !deprecationOf(options.state, "test", test.id))
      .map((test) => test.id)
      .sort();
    if (testIds.length === 0) {
      problems.push({ kind: "no_tests", acceptanceCriterionId: criterionId });
      continue;
    }
    for (const testId of testIds) {
      const onPlatforms = (results.tests.get(testId) ?? []).filter((result) => !result.excluded);
      if (onPlatforms.length === 0) {
        problems.push({ kind: "not_passing", acceptanceCriterionId: criterionId, testId, platform: null, result: "never_run" });
        continue;
      }
      for (const result of onPlatforms) {
        const outcome = latestOutcome(result);
        if (outcome === "not_applicable") {
          continue;
        }
        if (outcome !== "passed") {
          problems.push({ kind: "not_passing", acceptanceCriterionId: criterionId, testId, platform: result.platform, result: outcome });
        } else if (result.stale) {
          problems.push({ kind: "not_passing", acceptanceCriterionId: criterionId, testId, platform: result.platform, result: "stale" });
        } else if (result.lastResult && !runs.has(result.lastResult.runId)) {
          runs.set(result.lastResult.runId, evidenceRun(result.lastResult));
        }
      }
    }
  }
  return { problems, runs: [...runs.values()] };
}

function evidenceRun(result: TestResult): EvidenceRun {
  return {
    run_id: result.runId,
    source: result.importedFrom ?? "local",
    ...(result.platform ? { platform: result.platform } : {}),
    ...(result.commit ? { commit: result.commit } : {}),
    dirty: result.dirty,
  };
}

const RESULT_WORDS: Record<Extract<TestCheckProblem, { kind: "not_passing" }>["result"], string> = {
  failed: "failed",
  incomplete: "did not finish",
  skipped: "skipped",
  never_run: "never run",
  stale: "stale, because it passed before its criterion last changed",
};

/** The problems as lines people can act on, such as "TEST-012 (AC-003) on linux: failed". */
export function describeTestCheckProblems(problems: TestCheckProblem[]): string[] {
  return problems.map((problem) =>
    problem.kind === "no_tests"
      ? `${problem.acceptanceCriterionId} has no test scenario`
      : `${problem.testId} (${problem.acceptanceCriterionId})${problem.platform ? ` on ${problem.platform}` : ""}: ${RESULT_WORDS[problem.result]}`,
  );
}

/** The repository root holding an events folder, for reading its current commit. */
export function repositoryOf(eventsRoot: string): string {
  return repositoryRootForEvents(path.resolve(eventsRoot));
}
