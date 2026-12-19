import {
  formatPlatformList,
  formatPlatformName,
  type EntityKind,
  type NodeTestStatusView,
  type PlatformResultsView,
  type ProjectionViewModel,
  type TestResultView,
  type TestResultsView,
  type TestStatus,
  type TestStatusCountsView,
} from "../contract/projectionViewModel.js";
import { UNTESTED_DESCRIPTION } from "./Badges.js";
import { Tooltip } from "./Tooltip.js";

export const TEST_RESULT_DESCRIPTIONS = {
  passed: "The test passed the last time it ran.",
  failed: "The test failed the last time it ran.",
  incomplete: "The test started but never finished, for example because the run stopped or crashed.",
  never_run: "No result has been received for this test yet. It is not counted as passing or failing.",
  flaky: "The test passed only after the test framework retried it.",
  stale: "The acceptance criterion has changed since the commit this result came from, so the result may no longer apply.",
  skipped: "Recent runs skipped this test. The result shown is from before it was skipped.",
  running: "A test run that has not finished yet is running this test.",
  notRunOn: "This repository expects test results from these platforms, but this test has results only from others. Its status is unchanged.",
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

/** What a test status means for anything above a single test, which takes the worst status beneath it. */
export const GROUP_TEST_STATUS_DESCRIPTIONS: Record<TestStatus, string> = {
  passed: "Every test beneath this passed the last time it ran.",
  failed: "At least one test beneath this failed the last time it ran.",
  incomplete: "No test beneath this failed, but at least one started and never finished.",
  partial_coverage: "Some acceptance criteria beneath this have tests, but at least one has none, so it is not fully tested. None has failed.",
  no_tests: "None of the acceptance criteria beneath this has a test yet.",
  never_run: "Tests exist beneath this, but at least one has never run or has only been skipped. None has failed.",
};

const GROUP_LABEL_DESCRIPTIONS = {
  stale: "At least one test result beneath this came from before its acceptance criterion last changed.",
  flaky: "At least one test beneath this passed only after the test framework retried it.",
  skipped: "Recent runs skipped at least one test beneath this.",
  running: "A test run that has not finished yet is running at least one test beneath this.",
  notRunOn: "This repository expects test results from these platforms, but at least one test beneath this has results only from others. The status is unchanged.",
} as const;

/** A node's test status followed by any labels carried up from the tests beneath it. */
export function TestStatusPills({ testStatus, kind }: { testStatus: NodeTestStatusView; kind: EntityKind }) {
  const single = kind === "test";
  const description = single
    ? TEST_RESULT_DESCRIPTIONS[testStatus.status === "no_tests" || testStatus.status === "partial_coverage" ? "never_run" : testStatus.status]
    : kind === "acceptance_criterion" && testStatus.status === "no_tests"
      ? UNTESTED_DESCRIPTION
      : GROUP_TEST_STATUS_DESCRIPTIONS[testStatus.status];
  const labels: Array<{ kind: "stale" | "flaky" | "skipped" | "running" | "notRunOn"; label: string }> = [];
  if (testStatus.stale) labels.push({ kind: "stale", label: "Stale" });
  if (testStatus.flaky) labels.push({ kind: "flaky", label: "Flaky" });
  if (testStatus.skipped) {
    labels.push({ kind: "skipped", label: testStatus.skippedOn.length > 0 ? `Skipped on ${formatPlatformList(testStatus.skippedOn)}` : "Skipped" });
  }
  if (testStatus.running) labels.push({ kind: "running", label: "Running" });
  if (testStatus.notRunOn.length > 0) labels.push({ kind: "notRunOn", label: `Not run on ${formatPlatformList(testStatus.notRunOn)}` });
  return (
    <span className="pf-test-status">
      <Pill
        className={`pf-badge--test-status pf-badge--test-status-${testStatus.status}`}
        label={TEST_STATUS_LABELS[testStatus.status]}
        description={description}
        data={{ "data-test-status": testStatus.status }}
      />
      {labels.map(({ kind, label }) => (
        <span key={kind}>
          {" "}
          <Pill
            className={`pf-badge--flag pf-badge--flag-${kind}`}
            label={label}
            description={single ? TEST_RESULT_DESCRIPTIONS[kind] : GROUP_LABEL_DESCRIPTIONS[kind]}
            data={{ "data-flag": kind }}
          />
        </span>
      ))}
    </span>
  );
}

function Pill({ className, label, description, data }: { className: string; label: string; description: string; data?: Record<string, string> }) {
  return (
    <Tooltip content={description}>
      <span className={`pf-badge ${className}`} {...data}>
        {label}
      </span>
    </Tooltip>
  );
}

/** The status of a test's last result, or "Never run". */
export function ResultBadge({ results }: { results: Pick<TestResultsView, "lastResult"> }) {
  const status = results.lastResult?.status ?? "never_run";
  const label = status === "never_run" ? "Never run" : status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <Pill
      className={`pf-badge--result pf-badge--result-${status}`}
      label={label}
      description={TEST_RESULT_DESCRIPTIONS[status]}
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
  results: TestResultsView;
  /** Reference time for ages, usually the projection's generatedAt. */
  now: string;
  /** Branch being viewed, to label results from other branches. */
  branch: string | null;
};

/**
 * One line describing a test's result, for example
 * "Passed 3 days ago · 2 commits ago" or "Failing since 1 day ago, last passed 4 days ago".
 * A test without a result is shown as never run, never as a pass or failure.
 */
export function TestResultSummary({ results, now, branch }: TestResultSummaryProps) {
  const result = results.lastResult;

  return (
    <span className="pf-result">
      <ResultBadge results={results} />
      {result ? (
        <>
          {" "}
          <span className="pf-result__age">{describeAge(results, result, now)}</span>
          <ResultFlags results={results} result={result} branch={branch} now={now} />
        </>
      ) : (
        <ResultFlags results={results} result={null} branch={branch} now={now} />
      )}
      {results.platforms.length > 0 ? <PlatformResults platforms={results.platforms} now={now} branch={branch} /> : null}
    </span>
  );
}

/** Each platform's latest result, shown when results come from more than one platform. */
function PlatformResults({ platforms, now, branch }: { platforms: PlatformResultsView[]; now: string; branch: string | null }) {
  return (
    <ul className="pf-platforms" aria-label="Results by platform">
      {platforms.map((platform) => {
        const results: TestResultsView = {
          lastResult: platform.lastResult,
          lastPassed: null,
          failingSince: null,
          skippedSince: platform.skippedSince,
          runningSince: platform.runningSince,
          stale: platform.stale,
          platforms: [],
        };
        return (
          <li key={platform.platform} className="pf-platforms__item" data-platform={platform.platform}>
            <span className="pf-platforms__name">{formatPlatformName(platform.platform)}</span>{" "}
            <ResultBadge results={results} />
            {platform.lastResult ? (
              <>
                {" "}
                <span className="pf-result__age">
                  {formatAge(platform.lastResult.finishedAt, now)}
                  {commitAge(platform.lastResult)}
                  {importedText(platform.lastResult)}
                </span>
              </>
            ) : null}
            <ResultFlags results={results} result={platform.lastResult} branch={branch} now={now} />
          </li>
        );
      })}
    </ul>
  );
}

/** " · from github" for a result imported from a configured source. */
function importedText(result: TestResultView): string {
  return result.importedFrom ? ` · from ${result.importedFrom}` : "";
}

function describeAge(results: TestResultsView, result: TestResultView, now: string): string {
  if (result.status !== "passed" && results.failingSince) {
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
      {result?.status === "failed" && result.message ? <span className="pf-result__message">{result.message}</span> : null}
    </>
  );
}

/** Counts of acceptance criteria by test status, worst first. Never a percentage. */
export function TestStatusCounts({ counts }: { counts: TestStatusCountsView }) {
  const order: Array<keyof TestStatusCountsView> = ["passed", "failed", "incomplete", "never_run", "no_tests"];
  return (
    <span className="pf-counts" aria-label="Acceptance criteria by test status">
      {order.map((status, index) => (
        <span
          key={status}
          className={`pf-counts__item pf-counts__item--${status}${counts[status] > 0 ? " pf-counts__item--some" : ""}`}
          data-count={status}
        >
          {index > 0 ? " · " : ""}
          {counts[status]} {TEST_STATUS_LABELS[status].toLowerCase()}
        </span>
      ))}
    </span>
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

