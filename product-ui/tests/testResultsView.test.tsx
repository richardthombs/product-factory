// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type {
  PlatformResultsView,
  ProjectionViewModel,
  TestResultView,
  TestResultsView,
  TestView,
} from "../src/contract/projectionViewModel.js";
import { GROUP_TEST_STATUS_DESCRIPTIONS, ProductModelView, TEST_RESULT_DESCRIPTIONS, UNTESTED_DESCRIPTION } from "../src/renderer/index.js";
import { readFileSync } from "node:fs";
import path from "node:path";

/** The declarations of the stylesheet rule whose selector list includes a class. */
function colourRuleFor(className: string): string {
  const css = readFileSync(path.resolve(import.meta.dirname, "..", "src", "client", "styles.css"), "utf8");
  const rule = css.split("}").find((block) => block.split("{")[0].split(",").some((selector) => selector.trim() === `.${className}`));
  return rule?.split("{")[1]?.trim() ?? "";
}
import { createProjectionFixture, neverRun, statusCounts, testStatus } from "./fixtures/projectionFixture.js";

afterEach(cleanup);

// The fixture's generatedAt, used as "now" for ages.
const NOW = Date.parse("2026-06-01T12:00:00.000Z");
const ago = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();

function result(overrides: Partial<TestResultView>): TestResultView {
  return {
    status: "passed",
    finishedAt: ago(72),
    runId: "run-1",
    commit: "1234567890abcdef1234567890abcdef12345678",
    commitsAgo: 3,
    branch: "feature/example",
    dirty: false,
    source: "local",
    durationMs: 12,
    message: null,
    flaky: false,
    platform: null,
    importedFrom: null,
    ...overrides,
  };
}

/** A test's results on no particular platform. */
function results(overrides: Partial<TestResultsView>): PlatformResultsView[] {
  return [{ ...neverRun()[0], ...overrides }];
}

/** A test's status follows from its results, as the server would work it out. */
function statusFromResults([testResults]: PlatformResultsView[]) {
  return testStatus(testResults.lastResult?.status ?? "never_run", {
    stale: testResults.stale,
    flaky: testResults.lastResult?.flaky ?? false,
    skipped: testResults.skippedSince !== null,
    running: testResults.runningSince !== null,
  });
}

function test(id: string, description: string | null, testResults: PlatformResultsView[]): TestView {
  return { kind: "test", id, description, filePath: null, testName: null, revision: null, changes: [], results: testResults, testStatus: statusFromResults(testResults) };
}

/**
 * The base fixture with results received:
 * - AC-001 (Failed, with every label): TEST-001 passed 3 days ago, TEST-002 failing, TEST-003 passed on
 *   another branch (stale, flaky), TEST-005 skipped and running, TEST-006 incomplete
 * - AC-002: No tests
 * - AC-003 (Never run): TEST-004 never run
 * - an orphan result for TEST-999
 */
function projectionWithResults(): ProjectionViewModel {
  const projection = createProjectionFixture();
  const requirement = projection.capabilities[0].features[0].requirements[0];
  const [ac001, ac002] = requirement.acceptanceCriteria;

  ac001.tests[0].results = results({ lastResult: result({}), lastPassed: result({}) });
  ac001.tests[0].testStatus = statusFromResults(ac001.tests[0].results);
  ac001.tests.push(
    test("TEST-002", "Export a requirement set and check the Markdown headings.", results({
      lastResult: result({ status: "failed", finishedAt: ago(24), message: "expected '## Heading' to be present", runId: "run-9" }),
      lastPassed: result({ finishedAt: ago(96), commitsAgo: 5 }),
      failingSince: ago(24),
    })),
    test("TEST-003", "Export on another branch.", results({
      lastResult: result({ commitsAgo: null, branch: "feature/other", dirty: true, flaky: true }),
      lastPassed: result({ commitsAgo: null, branch: "feature/other", dirty: true, flaky: true }),
      stale: true,
    })),
    test("TEST-005", "A test that later runs skip.", results({
      lastResult: result({ finishedAt: ago(48) }),
      lastPassed: result({ finishedAt: ago(48) }),
      skippedSince: ago(2),
      runningSince: ago(0),
    })),
    test("TEST-006", "A test whose run stopped.", results({
      lastResult: result({ status: "incomplete", finishedAt: ago(5), message: "The test started but did not finish." }),
      failingSince: ago(5),
    })),
  );
  const everyLabel = { stale: true, flaky: true, skipped: true, running: true };
  ac001.testStatus = testStatus("failed", everyLabel);
  ac002.testStatus = testStatus("no_tests");
  requirement.acceptanceCriteria.push({
    kind: "acceptance_criterion",
    id: "AC-003",
    text: "Given a large export, when it runs, then it completes.",
    revision: null,
    changes: [],
    tests: [test("TEST-004", "Export a large requirement set.", neverRun())],
    testStatus: testStatus("never_run"),
  });
  const counts = statusCounts({ failed: 1, never_run: 1, no_tests: 1 });
  for (const node of [requirement, projection.capabilities[0].features[0], projection.capabilities[0], projection.product]) {
    node.testStatus = testStatus("failed", everyLabel);
    node.testStatusCounts = counts;
  }
  projection.testResults = {
    received: true,
    runCount: 3,
    folder: "test-events",
    unreadableLines: 0,
    declaredPlatforms: [],
    recordedPlatforms: [],
    ignoredRunCount: 0,
    orphans: [{ testId: "TEST-999", results: results({ lastResult: result({ status: "failed", message: "boom", finishedAt: ago(1) }), failingSince: ago(1) }) }],
  };
  return projection;
}

function renderAndSelect(projection: ProjectionViewModel, id: string): HTMLElement {
  render(<ProductModelView projection={projection} />);
  fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
  const row = document.querySelector<HTMLElement>(`.pf-review__tree [data-entity-id="${id}"] > .pf-tree__row`)!;
  fireEvent.click(within(row).getByRole("button", { name: new RegExp(`^${id}`) }));
  return screen.getByRole("region", { name: "Entity details" });
}

function fact(details: HTMLElement, label: string): HTMLElement {
  return within(details).getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;
}

/** Text as a reader sees it, without the hidden tooltip explanations. */
function visibleText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[role="tooltip"]').forEach((tooltip) => tooltip.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function tooltipOf(element: Element): string | null {
  const trigger = element.closest(".pf-tooltip__trigger");
  const id = trigger?.getAttribute("aria-describedby");
  return id ? document.getElementById(id)?.textContent ?? null : null;
}

describe("test results in the review UI", () => {
  it("shows a test's scenario description, or the file path and test name of an older test [TEST-106]", () => {
    let details = renderAndSelect(projectionWithResults(), "TEST-002");
    expect(fact(details, "Scenario").textContent).toBe("Export a requirement set and check the Markdown headings.");
    cleanup();

    details = renderAndSelect(projectionWithResults(), "TEST-001");
    expect(fact(details, "Scenario").textContent).toBe("No description recorded");
    expect(fact(details, "File").textContent).toBe("tests/export.test.ts");
    expect(fact(details, "Test name").textContent).toBe("exports requirements as markdown");
  });

  it("shows a test's result status and how long ago it ran [TEST-107]", () => {
    const details = renderAndSelect(projectionWithResults(), "TEST-001");
    const lastResult = fact(details, "Last result");
    expect(visibleText(lastResult)).toMatch(/^Passed 3 days ago/);
    expect(lastResult.querySelector('[data-result="passed"]')).not.toBeNull();
  });

  it("shows how many commits ago a result was produced when its commit is reachable [TEST-109]", () => {
    const details = renderAndSelect(projectionWithResults(), "TEST-001");
    expect(visibleText(fact(details, "Last result"))).toContain("Passed 3 days ago · 3 commits ago");
  });

  it("shows the branch or short commit instead of a commit count when the result's commit is not reachable [TEST-111]", () => {
    let details = renderAndSelect(projectionWithResults(), "TEST-003");
    expect(fact(details, "Last result").textContent).toContain("3 days ago · on feature/other");
    expect(fact(details, "Last result").textContent).not.toMatch(/commits? ago/);
    cleanup();

    const projection = projectionWithResults();
    const unreachable = projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0].tests[2];
    unreachable.results[0].lastResult = result({ commitsAgo: null, branch: null, commit: "abcdef1234567890abcdef1234567890abcdef12" });
    details = renderAndSelect(projection, "TEST-003");
    expect(fact(details, "Last result").textContent).toContain("3 days ago · at abcdef1");
  });

  it("labels results from another branch or from a working tree with uncommitted changes [TEST-112]", () => {
    const details = renderAndSelect(projectionWithResults(), "TEST-003");
    const lastResult = fact(details, "Last result");
    const branch = lastResult.querySelector('[data-flag="otherBranch"]')!;
    const dirty = lastResult.querySelector('[data-flag="dirty"]')!;
    expect(branch.textContent).toBe("Branch feature/other");
    expect(dirty.textContent).toBe("Uncommitted changes");
    expect(tooltipOf(dirty)).toBe(TEST_RESULT_DESCRIPTIONS.dirty);

    cleanup();
    const sameBranch = renderAndSelect(projectionWithResults(), "TEST-001");
    expect(fact(sameBranch, "Last result").querySelector('[data-flag="otherBranch"]')).toBeNull();
  });

  it("shows when a failing test started failing and when it last passed [TEST-113]", () => {
    const details = renderAndSelect(projectionWithResults(), "TEST-002");
    const lastResult = fact(details, "Last result");
    expect(visibleText(lastResult)).toContain("Failed Failing since 1 day ago, last passed 4 days ago · 5 commits ago");
    expect(lastResult.textContent).toContain("expected '## Heading' to be present");
  });

  it("labels stale, flaky, skipped, incomplete and running results with explanations [TEST-114]", () => {
    render(<ProductModelView projection={projectionWithResults()} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
    const flag = (testId: string, kind: string) =>
      document.querySelector(`.pf-doc__test[data-entity-id="${testId}"] [data-flag="${kind}"]`);
    // Select the requirement so its tests are written out in the document.
    const row = document.querySelector<HTMLElement>('.pf-review__tree [data-entity-id="REQ-001"] > .pf-tree__row')!;
    fireEvent.click(within(row).getByRole("button", { name: /^REQ-001/ }));

    expect(tooltipOf(flag("TEST-003", "stale")!)).toBe(TEST_RESULT_DESCRIPTIONS.stale);
    expect(tooltipOf(flag("TEST-003", "flaky")!)).toBe(TEST_RESULT_DESCRIPTIONS.flaky);
    expect(flag("TEST-005", "skipped")!.textContent).toBe("Skipped since 2 hours ago");
    expect(tooltipOf(flag("TEST-005", "skipped")!)).toBe(TEST_RESULT_DESCRIPTIONS.skipped);
    expect(tooltipOf(flag("TEST-005", "running")!)).toBe(TEST_RESULT_DESCRIPTIONS.running);
    const incomplete = document.querySelector('.pf-doc__test[data-entity-id="TEST-006"] [data-result="incomplete"]')!;
    expect(visibleText(incomplete)).toBe("Incomplete");
    expect(tooltipOf(incomplete)).toBe(TEST_RESULT_DESCRIPTIONS.incomplete);
  });

  it("shows Never run in neutral grey for a test with no result and for every node above it whose worst status is Never run [TEST-115]", () => {
    const details = renderAndSelect(projectionWithResults(), "TEST-004");
    const badge = fact(details, "Last result").querySelector('[data-result="never_run"]')!;
    expect(visibleText(badge)).toBe("Never run");
    expect(badge.className).toContain("pf-badge--result-never_run");
    expect(fact(details, "Last result").querySelector('[data-result="passed"], [data-result="failed"]')).toBeNull();

    const testRow = document.querySelector('.pf-review__tree [data-entity-id="TEST-004"] > .pf-tree__row')!;
    expect(testRow.querySelector('[data-test-status="never_run"]')!.className).toContain("pf-badge--test-status-never_run");
    const acRow = document.querySelector('.pf-review__tree [data-entity-id="AC-003"] > .pf-tree__row')!;
    const status = acRow.querySelector('[data-test-status]')!;
    expect(status.getAttribute("data-test-status")).toBe("never_run");
    expect(visibleText(status)).toBe("Never run");
    expect(status.className).toContain("pf-badge--test-status-never_run");
    expect(tooltipOf(status)).toBe(GROUP_TEST_STATUS_DESCRIPTIONS.never_run);
  });

  it("shows No tests for a node with no tests beneath it, distinct from Never run [TEST-116]", () => {
    const projection = projectionWithResults();
    projection.capabilities[0].features[0].requirements[0].testStatus = testStatus("no_tests");
    renderAndSelect(projection, "AC-002");
    const row = document.querySelector('.pf-review__tree [data-entity-id="AC-002"] > .pf-tree__row')!;
    const badge = row.querySelector("[data-test-status]")!;
    expect(badge.getAttribute("data-test-status")).toBe("no_tests");
    expect(visibleText(badge)).toBe("No tests");
    expect(tooltipOf(badge)).toBe(UNTESTED_DESCRIPTION);

    const requirement = document.querySelector('.pf-review__tree [data-entity-id="REQ-001"] > .pf-tree__row [data-test-status]')!;
    expect(visibleText(requirement)).toBe("No tests");
    expect(tooltipOf(requirement)).toBe(GROUP_TEST_STATUS_DESCRIPTIONS.no_tests);
    expect(GROUP_TEST_STATUS_DESCRIPTIONS.no_tests).not.toBe(GROUP_TEST_STATUS_DESCRIPTIONS.never_run);
  });

  it("shows No tests in red [TEST-139]", async () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
    const badge = document.querySelector('.pf-review__tree [data-entity-id="AC-002"] > .pf-tree__row [data-test-status="no_tests"]')!;
    expect(badge.className).toContain("pf-badge--test-status-no_tests");
    expect(colourRuleFor("pf-badge--test-status-no_tests")).toBe(colourRuleFor("pf-badge--test-status-failed"));
    expect(colourRuleFor("pf-badge--test-status-failed")).toContain("#a40e26");
  });

  it("shows Partial coverage in the warning colour, explaining that some acceptance criteria have no tests [TEST-140]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
    const badge = document.querySelector('.pf-review__tree [data-entity-id="REQ-001"] > .pf-tree__row [data-test-status]')!;
    expect(badge.getAttribute("data-test-status")).toBe("partial_coverage");
    expect(visibleText(badge)).toBe("Partial coverage");
    expect(tooltipOf(badge)).toBe(GROUP_TEST_STATUS_DESCRIPTIONS.partial_coverage);
    expect(GROUP_TEST_STATUS_DESCRIPTIONS.partial_coverage).toContain("at least one has none");
    expect(colourRuleFor("pf-badge--test-status-partial_coverage")).toContain("var(--pf-warning-text)");
  });

  it("explains how to set up test reporting when no test runs have been received [TEST-117]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    const notice = screen.getByRole("region", { name: "Test results" });
    expect(notice.textContent).toContain("No test runs received yet");
    expect(notice.textContent).toContain("ProductTestReporter");
    expect(notice.textContent).toContain("[TEST-012]");
    expect(notice.textContent).toContain("test-events");

    cleanup();
    render(<ProductModelView projection={projectionWithResults()} />);
    expect(screen.getByRole("region", { name: "Test results" }).textContent).not.toContain("No test runs received yet");
  });

  it("shows how many acceptance criteria have each test status for requirements, features, capabilities and the product, not a percentage [TEST-118]", () => {
    for (const id of ["REQ-001", "FEAT-001", "CAP-001", "PROD-001"]) {
      const details = id === "PROD-001"
        ? (render(<ProductModelView projection={projectionWithResults()} />), screen.getByRole("region", { name: "Entity details" }))
        : renderAndSelect(projectionWithResults(), id);
      const counts = fact(details, "Acceptance criteria");
      expect(counts.textContent, id).toBe("0 passed · 1 failed · 0 incomplete · 1 never run · 1 no tests");
      expect(details.textContent).not.toContain("%");
      cleanup();
    }
  });

  it("shows a feature's or capability's recorded status followed by its test status, each explained [TEST-132]", () => {
    renderAndSelect(projectionWithResults(), "FEAT-001");
    for (const id of ["FEAT-001", "CAP-001"]) {
      const row = document.querySelector(`.pf-review__tree [data-entity-id="${id}"] > .pf-tree__row`)!;
      const pills = [...row.querySelectorAll(".pf-badge")];
      expect(pills[0].className, id).toContain("pf-badge--status");
      expect(pills[1].getAttribute("data-test-status"), id).toBe("failed");
      expect(tooltipOf(pills[0]), id).toBeTruthy();
      expect(tooltipOf(pills[1]), id).toBe(GROUP_TEST_STATUS_DESCRIPTIONS.failed);
    }
  });

  it("shows only a test status for tests, acceptance criteria and requirements [TEST-133]", () => {
    renderAndSelect(projectionWithResults(), "FEAT-001");
    for (const id of ["TEST-001", "AC-001", "REQ-001"]) {
      const row = document.querySelector(`.pf-review__tree [data-entity-id="${id}"] > .pf-tree__row`)!;
      expect(row.querySelector(".pf-badge--status"), id).toBeNull();
      expect(row.querySelectorAll("[data-test-status]"), id).toHaveLength(1);
    }
    const testPill = document.querySelector('.pf-review__tree [data-entity-id="TEST-001"] > .pf-tree__row [data-test-status]')!;
    expect(visibleText(testPill)).toBe("Passed");
    expect(tooltipOf(testPill)).toBe(TEST_RESULT_DESCRIPTIONS.passed);
  });

  it("shows the product's test status in the header [TEST-134]", () => {
    render(<ProductModelView projection={projectionWithResults()} />);
    const summary = screen.getByLabelText("Projection summary");
    const status = within(summary).getByText("Test status", { selector: "dt" }).nextElementSibling!;
    expect(status.querySelector("[data-test-status]")!.getAttribute("data-test-status")).toBe("failed");
  });

  it("shows Stale, Flaky, Skipped and Running labels after a node's test status, each explained [TEST-135]", () => {
    renderAndSelect(projectionWithResults(), "FEAT-001");
    const row = document.querySelector('.pf-review__tree [data-entity-id="REQ-001"] > .pf-tree__row')!;
    const labels = [...row.querySelectorAll("[data-flag]")];
    expect(labels.map((label) => visibleText(label))).toEqual(["Stale", "Flaky", "Skipped", "Running"]);
    expect(tooltipOf(labels[0])).toContain("before its acceptance criterion last changed");
    expect(tooltipOf(labels[1])).toContain("only after the test framework retried it");
    // Labels come after the test status.
    const status = row.querySelector("[data-test-status]")!;
    expect(status.compareDocumentPosition(labels[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lists results for TEST ids that are not in the product model [TEST-119]", () => {
    render(<ProductModelView projection={projectionWithResults()} />);
    const notice = screen.getByRole("region", { name: "Test results" });
    const orphan = notice.querySelector('[data-orphan="TEST-999"]')!;
    expect(notice.textContent).toContain("Results for tests that are not in the product model");
    expect(orphan.textContent).toContain("TEST-999");
    expect(orphan.textContent).toContain("Failed");
    expect(orphan.textContent).toContain("boom");
  });

  describe("implemented features", () => {
    function projectionWithFeature(status: "passed" | "failed", flaky = false): ProjectionViewModel {
      const projection = projectionWithResults();
      projection.glossary.featureStatuses.implemented = "Built, with test scenarios for its acceptance criteria.";
      const feature = projection.capabilities[0].features[0];
      feature.status = "implemented";
      feature.testStatus = testStatus(status, { flaky });
      return projection;
    }

    function featureRowPills(): Element[] {
      const row = document.querySelector('.pf-review__tree [data-entity-id="FEAT-001"] > .pf-tree__row')!;
      return [...row.querySelectorAll(".pf-badge")];
    }

    it("shows an implemented feature whose test status is Passed as Implemented followed by Passed, with no Verified badge [TEST-128]", () => {
      const details = renderAndSelect(projectionWithFeature("passed"), "FEAT-001");

      expect(featureRowPills().map((pill) => visibleText(pill))).toEqual(["Implemented", "Passed"]);
      expect(tooltipOf(featureRowPills()[0])).toBe("Built, with test scenarios for its acceptance criteria.");
      expect(tooltipOf(featureRowPills()[1])).toBe(GROUP_TEST_STATUS_DESCRIPTIONS.passed);
      expect(visibleText(fact(details, "Status"))).toBe("Implemented");
      expect(visibleText(fact(details, "Test status"))).toBe("Passed");
      expect(document.body.textContent).not.toContain("Verified");
    });

    it("shows an implemented feature whose test status is not Passed as Implemented followed by that status [TEST-129]", () => {
      renderAndSelect(projectionWithFeature("failed"), "FEAT-001");

      expect(featureRowPills().map((pill) => visibleText(pill))).toEqual(["Implemented", "Failed"]);
      expect(featureRowPills()[1].getAttribute("data-test-status")).toBe("failed");
    });

    it("shows a Flaky label after Implemented and Passed when a feature relies on a flaky pass [TEST-130]", () => {
      const details = renderAndSelect(projectionWithFeature("passed", true), "FEAT-001");

      expect(featureRowPills().map((pill) => visibleText(pill))).toEqual(["Implemented", "Passed", "Flaky"]);
      expect(visibleText(fact(details, "Test status"))).toBe("Passed Flaky");
      expect(tooltipOf(fact(details, "Test status").querySelector('[data-flag="flaky"]')!)).toContain("retried");
    });
  });
});



