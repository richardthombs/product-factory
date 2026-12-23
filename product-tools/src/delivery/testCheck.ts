// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { workspaceAt } from "../config/workspace.js";
import { deprecationOf } from "../domain/deprecation.js";
import type { ProductModelState } from "../projection/types.js";
import type { EvidenceRun } from "../schemas/events.js";
import { createGitFacts } from "../testResults/gitFacts.js";
import { latestOutcome, projectTestResults, type PlatformResultState, type TestOutcome, type TestResult } from "../testResults/projectResults.js";
import { operatingSystemName } from "../testResults/events.js";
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
  /** This machine's operating system, such as windows. Defaults to the one running. */
  platform?: string;
};

/**
 * Checks that local test runs show every test scenario under the given
 * acceptance criteria passing: every criterion that is not deprecated has at
 * least one scenario that is not deprecated, and every such scenario's latest
 * local result is a pass that is not stale. Only runs recorded in this
 * test-events folder count; runs imported from CI never block, whatever
 * platforms are declared. A scenario excluded from this machine's platform is
 * left out, since it cannot run here.
 */
export async function checkCriteriaTests(acceptanceCriterionIds: string[], options: TestCheckOptions): Promise<TestCheckResult> {
  const repoRoot = repositoryRootForEvents(options.eventsRoot);
  const workspace = workspaceAt(repoRoot);
  const read = await readTestEvents(options.testEventsDir ?? workspace.testEvents);
  const localRuns = new Map([...read.runs].filter(([, run]) => run.importedFrom === null));
  const results = projectTestResults({
    read: { ...read, runs: localRuns, events: read.events.filter(({ event }) => localRuns.has(event.run_id)) },
    state: options.state,
    productEvents: options.events,
    repoRoot,
    git: createGitFacts(repoRoot),
    // Each platform that ran a scenario locally keeps its own result; the latest of them counts.
    platforms: [],
  });
  const here = options.platform ?? operatingSystemName(process.platform);

  const problems: TestCheckProblem[] = [];
  const runs = new Map<string, EvidenceRun>();
  for (const criterionId of acceptanceCriterionIds) {
    // A criterion being removed has nothing left to test.
    if (deprecationOf(options.state, "acceptance_criterion", criterionId)) {
      continue;
    }
    const tests = [...options.state.tests.values()]
      .filter((test) => test.acceptanceCriterionId === criterionId && !deprecationOf(options.state, "test", test.id))
      .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
    if (tests.length === 0) {
      problems.push({ kind: "no_tests", acceptanceCriterionId: criterionId });
      continue;
    }
    for (const test of tests) {
      if (test.excludedPlatforms?.includes(here)) {
        continue;
      }
      const latest = latestLocal((results.tests.get(test.id) ?? []).filter((result) => !result.excluded && result.platform !== null));
      if (!latest) {
        problems.push({ kind: "not_passing", acceptanceCriterionId: criterionId, testId: test.id, platform: null, result: "never_run" });
        continue;
      }
      const outcome = latestOutcome(latest);
      if (outcome !== "passed") {
        problems.push({ kind: "not_passing", acceptanceCriterionId: criterionId, testId: test.id, platform: latest.platform, result: outcome === "not_applicable" ? "never_run" : outcome });
      } else if (latest.stale) {
        problems.push({ kind: "not_passing", acceptanceCriterionId: criterionId, testId: test.id, platform: latest.platform, result: "stale" });
      } else if (latest.lastResult && !runs.has(latest.lastResult.runId)) {
        runs.set(latest.lastResult.runId, evidenceRun(latest.lastResult));
      }
    }
  }
  return { problems, runs: [...runs.values()] };
}

/** Of a scenario's local results on each platform, the one that happened last, or undefined when it has none. */
function latestLocal(results: PlatformResultState[]): PlatformResultState | undefined {
  const when = (result: PlatformResultState) => [result.lastResult?.finishedAt ?? "", result.skippedSince ?? ""].sort().at(-1)!;
  return results.filter((result) => when(result) !== "").sort((a, b) => when(b).localeCompare(when(a)))[0];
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
