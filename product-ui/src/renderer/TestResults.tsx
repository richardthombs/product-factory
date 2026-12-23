// SPDX-License-Identifier: GPL-3.0-or-later
import type { ReactNode } from "react";
import {
  formatPlatformName,
  type EntityKind,
  type NodeTestStatusView,
  type PlatformResultsView,
  type PlatformTestStatusView,
  type ProjectionViewModel,
  type TestResultView,
  type TestResultsView,
  type TestStatus,
} from "../contract/projectionViewModel.js";
import { UNTESTED_DESCRIPTION } from "./Badges.js";
import { PlatformIcon } from "./PlatformIcon.js";
import { Tooltip } from "./Tooltip.js";

export const TEST_RESULT_DESCRIPTIONS = {
  passed: "The test passed the last time it ran.",
  failed: "The test failed the last time it ran.",
  incomplete: "The test started but never finished, for example because the run stopped or crashed.",
  never_run: "No result has been received for this test yet. It is not counted as passing or failing.",
  needs_rerun: "The test or its acceptance criterion was reworded after this result, so the result no longer counts. Run the test again.",
  flaky: "The test passed only after the test framework retried it.",
  stale: "The acceptance criterion has changed since the commit this result came from, so the result may no longer apply.",
  skipped: "Recent runs skipped this test. The result shown is from before it was skipped.",
  running: "A test run that has not finished yet is running this test.",
  dirty: "The run had uncommitted changes in its working tree, so the result may not match any commit.",
  otherBranch: "This result came from a different branch from the one being viewed.",
} as const;

export const TEST_STATUS_LABELS: Record<TestStatus, string> = {
  passed: "Passed",
  failed: "Failed",
  incomplete: "Incomplete",
  never_run: "Never run",
  partial_coverage: "Partial coverage",
  no_tests: "No tests",
};

/** What a result means for anything above a single test, which takes the worst result beneath it on each platform. */
export const GROUP_TEST_STATUS_DESCRIPTIONS: Record<TestStatus, string> = {
  passed: "Every test beneath this passed the last time it ran.",
  failed: "At least one test beneath this failed the last time it ran.",
  incomplete: "No test beneath this failed, but at least one started and never finished.",
  partial_coverage: "Some acceptance criteria beneath this have tests, but at least one has none, so it is not fully tested.",
  no_tests: "None of the acceptance criteria beneath this has a test yet.",
  never_run: "Tests exist beneath this, but at least one has never run or has only been skipped. None has failed.",
};

const GROUP_LABEL_DESCRIPTIONS = {
  stale: "At least one test result beneath this came from before its acceptance criterion last changed.",
  flaky: "At least one test beneath this passed only after the test framework retried it.",
  skipped: "Recent runs skipped at least one test beneath this.",
  running: "A test run that has not finished yet is running at least one test beneath this.",
} as const;

const LABELS = ["stale", "flaky", "skipped", "running"] as const;

/** "Windows: " before a description, or nothing for results without a platform. */
function onPlatform(platform: string | null): string {
  return platform ? `${formatPlatformName(platform)}: ` : "";
}

export const NEVER_RUN_ANYWHERE_DESCRIPTION = "Tests exist beneath this, but none has a result on any platform yet. It is not counted as passing or failing.";

/**
 * A node's test status: its coverage, when some acceptance criteria beneath it
 * have no tests, then one icon for each platform, green when every test
 * beneath it passed there, yellow when some did and red when none did.
 * Platforms are never combined, and no numbers are shown: they are in each
 * icon's tooltip and are read out by screen readers.
 */
export function TestStatusPills({ testStatus, kind }: { testStatus: NodeTestStatusView; kind: EntityKind }) {
  const items: ReactNode[] = [];
  if (testStatus.coverage !== "covered") {
    items.push(
      <Pill
        key="coverage"
        className={`pf-badge--test-status pf-badge--test-status-${testStatus.coverage}`}
        label={TEST_STATUS_LABELS[testStatus.coverage]}
        description={kind === "acceptance_criterion" && testStatus.coverage === "no_tests" ? UNTESTED_DESCRIPTION : GROUP_TEST_STATUS_DESCRIPTIONS[testStatus.coverage]}
        data={{ "data-test-status": testStatus.coverage }}
      />,
    );
  }
  if (testStatus.neverRun) {
    items.push(
      <Pill
        key="never-run"
        className="pf-badge--test-status pf-badge--test-status-never_run_anywhere"
        label={TEST_STATUS_LABELS.never_run}
        description={kind === "test" ? TEST_RESULT_DESCRIPTIONS.never_run : NEVER_RUN_ANYWHERE_DESCRIPTION}
        data={{ "data-test-status": "never_run" }}
      />,
    );
  }
  for (const entry of testStatus.platforms) {
    items.push(<PlatformStatusIcon key={entry.platform} entry={entry} single={kind === "test"} />);
  }
  return (
    <span className="pf-test-status">
      {items.map((item, index) => (
        <span key={index}>
          {index > 0 ? " " : null}
          {item}
        </span>
      ))}
    </span>
  );
}

/** "Linux: 3 of 4 tests passed", or for a single test "Linux: passed". */
export function describePlatformStatus(entry: PlatformTestStatusView, single: boolean): { summary: string; detail: string } {
  const name = formatPlatformName(entry.platform);
  if (entry.status === "not_applicable") {
    return {
      summary: `${name}: not applicable`,
      detail: single
        ? `This test does not apply to ${name}, so it is not counted there and any results reported there are ignored.`
        : `None of the tests beneath this applies to ${name}.`,
    };
  }
  if (single) {
    const outcome = entry.passed
      ? "passed"
      : entry.failed ? "failed" : entry.incomplete ? "incomplete" : entry.skipped ? "skipped" : entry.needsRerun ? "needs re-run" : "never run";
    const detail = {
      passed: TEST_RESULT_DESCRIPTIONS.passed,
      failed: TEST_RESULT_DESCRIPTIONS.failed,
      incomplete: TEST_RESULT_DESCRIPTIONS.incomplete,
      skipped: "The latest run on this platform skipped this test, so it does not count as passed here.",
      "needs re-run": TEST_RESULT_DESCRIPTIONS.needs_rerun,
      "never run": "No result has been received for this test on this platform. It is not counted as passing or failing.",
    }[outcome];
    return { summary: `${name}: ${outcome}`, detail };
  }
  const others = (
    [
      [entry.failed, "failed"],
      [entry.incomplete, "incomplete"],
      [entry.skipped, "skipped"],
      [entry.needsRerun, "needing a re-run"],
      [entry.neverRun, "never run"],
      [entry.notApplicable, "not applicable"],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`);
  return {
    summary: `${name}: ${entry.passed} of ${entry.total} ${entry.total === 1 ? "test" : "tests"} passed`,
    detail: others.length > 0 ? `${others.join(", ")}.` : "Every test beneath this passed on this platform the last time it ran.",
  };
}

/**
 * A platform's icon coloured by how many of the tests beneath the node passed there: green all, yellow some, red none.
 * A single test that needs a re-run is yellow, since it has not failed.
 */
function PlatformStatusIcon({ entry, single }: { entry: PlatformTestStatusView; single: boolean }) {
  const { summary, detail } = describePlatformStatus(entry, single);
  const needsRerun = single && entry.needsRerun > 0;
  return (
    <Tooltip content={`${summary}. ${detail}`}>
      <span
        className={`pf-platform-status pf-platform-status--${needsRerun ? "needs_rerun" : entry.status}`}
        data-platform={entry.platform}
        data-status={entry.status}
        {...(needsRerun ? { "data-outcome": "needs_rerun" } : {})}
      >
        <PlatformIcon platform={entry.platform} />
        <span className="pf-visually-hidden">{summary}</span>
      </span>
    </Tooltip>
  );
}

/** The platform's icon, then the label. Screen readers hear, for example, "Windows: Passed". */
function ResultLabel({ platform, label }: { platform: string | null; label: string }) {
  if (!platform) {
    return <>{label}</>;
  }
  return (
    <>
      <PlatformIcon platform={platform} />
      <span className="pf-visually-hidden">{formatPlatformName(platform)}: </span>
      {label}
    </>
  );
}

function Pill({ className, label, description, data }: { className: string; label: ReactNode; description: string; data?: Record<string, string> }) {
  return (
    <Tooltip content={description}>
      <span className={`pf-badge ${className}`} {...data}>
        {label}
      </span>
    </Tooltip>
  );
}

/** What the result a re-run replaces was. */
const EARLIER_RESULT_WORDS = { passed: "a pass", failed: "a failure", incomplete: "a run that did not finish" } as const;

/** The status of a test's last result, "Needs re-run" once that result was invalidated, or "Never run", with the platform's icon when it has one. */
export function ResultBadge({ results, platform = null }: { results: Pick<TestResultsView, "lastResult"> & Partial<Pick<TestResultsView, "invalidated">>; platform?: string | null }) {
  if (results.lastResult && results.invalidated) {
    return (
      <Pill
        className="pf-badge--result pf-badge--result-needs_rerun"
        label={<ResultLabel platform={platform} label="Needs re-run" />}
        description={`${onPlatform(platform)}${TEST_RESULT_DESCRIPTIONS.needs_rerun} Reworded by ${results.invalidated.productEventId} after ${EARLIER_RESULT_WORDS[results.lastResult.status]}.`}
        data={{ "data-result": "needs_rerun" }}
      />
    );
  }
  const status = results.lastResult?.status ?? "never_run";
  return (
    <Pill
      className={`pf-badge--result pf-badge--result-${status}`}
      label={<ResultLabel platform={platform} label={TEST_STATUS_LABELS[status]} />}
      description={`${onPlatform(platform)}${TEST_RESULT_DESCRIPTIONS[status]}`}
      data={{ "data-result": status }}
    />
  );
}

type FlagKind = "flaky" | "stale" | "skipped" | "running" | "dirty" | "otherBranch";

function FlagPill({ kind, label }: { kind: FlagKind; label?: string }) {
  const labels: Record<FlagKind, string> = {
    flaky: "Flaky",
    stale: "Stale",
    skipped: "Skipped",
    running: "Running",
    dirty: "Uncommitted changes",
    otherBranch: "Other branch",
  };
  return (
    <Pill
      className={`pf-badge--flag pf-badge--flag-${kind}`}
      label={label ?? labels[kind]}
      description={TEST_RESULT_DESCRIPTIONS[kind]}
      data={{ "data-flag": kind }}
    />
  );
}

export type TestResultSummaryProps = {
  /** The test's results on each platform. */
  results: PlatformResultsView[];
  /** Reference time for ages, usually the projection's generatedAt. */
  now: string;
  /** Branch being viewed, to label results from other branches. */
  branch: string | null;
};

/**
 * A test's results, one line per platform, for example
 * "Passed 3 days ago · 2 commits ago" or "Failing since 1 day ago, last passed 4 days ago".
 * A test without a result is shown as never run, never as a pass or failure.
 */
export function TestResultSummary({ results, now, branch }: TestResultSummaryProps) {
  if (results.length === 1) {
    return <PlatformResultLine results={results[0]} now={now} branch={branch} />;
  }
  return (
    <ul className="pf-platforms" aria-label="Results by platform">
      {results.map((entry) => (
        <li key={entry.platform ?? "none"} className="pf-platforms__item" data-platform={entry.platform ?? undefined}>
          <PlatformResultLine results={entry} now={now} branch={branch} />
        </li>
      ))}
    </ul>
  );
}

function PlatformResultLine({ results, now, branch }: { results: PlatformResultsView; now: string; branch: string | null }) {
  if (results.excluded && results.platform) {
    const name = formatPlatformName(results.platform);
    return (
      <span className="pf-result" data-platform={results.platform}>
        <Pill
          className="pf-badge--result pf-badge--result-not_applicable"
          label={<ResultLabel platform={results.platform} label="Not applicable" />}
          description={`This test does not apply to ${name}. Any results reported on ${name} are ignored.`}
          data={{ "data-result": "not_applicable" }}
        />
      </span>
    );
  }
  const result = results.lastResult;
  return (
    <span className="pf-result" data-platform={results.platform ?? undefined}>
      <ResultBadge results={results} platform={results.platform} />
      {result ? (
        <>
          {" "}
          <span className="pf-result__age">{describeAge(results, result, now)}</span>
        </>
      ) : null}
      <ResultFlags results={results} result={result} branch={branch} now={now} />
    </span>
  );
}

/** " · from github" for a result imported from a configured source. */
function importedText(result: TestResultView): string {
  return result.importedFrom ? ` · from ${result.importedFrom}` : "";
}

function describeAge(results: TestResultsView, result: TestResultView, now: string): string {
  if (result.status !== "passed" && results.failingSince && !results.invalidated) {
    const since = `Failing since ${formatAge(results.failingSince, now)}`;
    const lastPassed = results.lastPassed
      ? `, last passed ${formatAge(results.lastPassed.finishedAt, now)}${commitAge(results.lastPassed)}`
      : ", never passed";
    return `${since}${lastPassed}${importedText(result)}`;
  }
  return `${formatAge(result.finishedAt, now)}${commitAge(result)}${importedText(result)}`;
}

/** " · 3 commits ago", " · at this commit", or " · on feature/x" / " · at abc1234" when the commit is not an ancestor. */
function commitAge(result: TestResultView): string {
  if (result.commitsAgo !== null) {
    return result.commitsAgo === 0 ? " · at this commit" : ` · ${plural(result.commitsAgo, "commit")} ago`;
  }
  if (result.branch) {
    return ` · on ${result.branch}`;
  }
  return result.commit ? ` · at ${result.commit.slice(0, 7)}` : "";
}

function ResultFlags({ results, result, branch, now }: { results: TestResultsView; result: TestResultView | null; branch: string | null; now: string }) {
  const flags: Array<{ kind: FlagKind; label?: string }> = [];
  if (result?.flaky) flags.push({ kind: "flaky" });
  if (results.stale) flags.push({ kind: "stale" });
  if (results.skippedSince) flags.push({ kind: "skipped", label: `Skipped since ${formatAge(results.skippedSince, now)}` });
  if (results.runningSince) flags.push({ kind: "running" });
  if (result?.dirty) flags.push({ kind: "dirty" });
  if (result?.branch && branch && result.branch !== branch) flags.push({ kind: "otherBranch", label: `Branch ${result.branch}` });

  return (
    <>
      {flags.map((flag) => (
        <span key={flag.kind}>
          {" "}
          <FlagPill kind={flag.kind} label={flag.label} />
        </span>
      ))}
      {result?.status === "failed" && result.message && !results.invalidated ? <span className="pf-result__message">{result.message}</span> : null}
    </>
  );
}

/** Explains missing results, and lists results for TEST ids the model does not contain. */
export function TestResultsNotice({ projection, now }: { projection: ProjectionViewModel; now: string }) {
  const { testResults } = projection;
  if (!testResults.received) {
    return (
      <section className="pf-notice pf-notice--results" aria-label="Test results">
        <p className="pf-notice__title">No test runs received yet</p>
        <p>
          Test results appear here once tests report them. Mark each test with the TEST id of the scenario it implements, in
          square brackets in its name, for example <code>{'it("exports headings [TEST-012]", …)'}</code>. Add{" "}
          <code>ProductTestReporter</code> to the vitest <code>reporters</code>, then run the tests. Results are read from{" "}
          <code>{testResults.folder}</code>.
        </p>
      </section>
    );
  }

  if (testResults.orphans.length === 0 && testResults.unreadableLines === 0) {
    return null;
  }

  return (
    <section className="pf-notice pf-notice--results" aria-label="Test results">
      {testResults.orphans.length > 0 ? (
        <>
          <p className="pf-notice__title">Results for tests that are not in the product model</p>
          <ul className="pf-orphans">
            {testResults.orphans.map((orphan) => (
              <li key={orphan.testId} data-orphan={orphan.testId}>
                <code>{orphan.testId}</code>{" "}
                <TestResultSummary results={orphan.results} now={now} branch={projection.source.branch} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {testResults.unreadableLines > 0 ? (
        <p>
          {plural(testResults.unreadableLines, "unreadable line")} in <code>{testResults.folder}</code> {testResults.unreadableLines === 1 ? "was" : "were"} skipped.
        </p>
      ) : null}
    </section>
  );
}

/** "just now", "5 minutes ago", "3 days ago". Locale-independent so output is stable. */
export function formatAge(from: string, now: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(now) - Date.parse(from)) / 1000));
  if (Number.isNaN(seconds)) {
    return from;
  }
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (minutes < 1) return "just now";
  if (hours < 1) return `${plural(minutes, "minute")} ago`;
  if (days < 1) return `${plural(hours, "hour")} ago`;
  if (days < 30) return `${plural(days, "day")} ago`;
  if (days < 365) return `${plural(Math.floor(days / 30), "month")} ago`;
  return `${plural(Math.floor(days / 365), "year")} ago`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

