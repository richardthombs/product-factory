// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type {
  ProjectionViewModel,
  TestResultView,
  TestResultsView,
  TestView,
} from "../src/contract/projectionViewModel.js";
import { ProductModelView, TEST_RESULT_DESCRIPTIONS, VERIFICATION_DESCRIPTIONS } from "../src/renderer/index.js";
import { createProjectionFixture, neverRun } from "./fixtures/projectionFixture.js";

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
    ...overrides,
  };
}

function results(overrides: Partial<TestResultsView>): TestResultsView {
  return { ...neverRun(), ...overrides };
}

function test(id: string, description: string | null, testResults: TestResultsView): TestView {
  return { kind: "test", id, description, filePath: null, testName: null, revision: null, changes: [], results: testResults };
}

/**
 * The base fixture with results received:
 * - AC-001 (failing): TEST-001 passed 3 days ago, TEST-002 failing, TEST-003 passed on another branch,
 *   TEST-005 skipped and running, TEST-006 incomplete
 * - AC-002: no test linked
 * - AC-003 (not yet verified): TEST-004 never run
 * - an orphan result for TEST-999
 */
function projectionWithResults(): ProjectionViewModel {
  const projection = createProjectionFixture();
  const requirement = projection.capabilities[0].features[0].requirements[0];
  const [ac001, ac002] = requirement.acceptanceCriteria;

  ac001.tests[0].results = results({ lastResult: result({}), lastPassed: result({}) });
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
  ac001.verification = { status: "failing", flaky: false, stale: true };
  ac002.verification = { status: "no_test", flaky: false, stale: false };
  requirement.acceptanceCriteria.push({
    kind: "acceptance_criterion",
    id: "AC-003",
    text: "Given a large export, when it runs, then it completes.",
    revision: null,
    changes: [],
    tests: [test("TEST-004", "Export a large requirement set.", neverRun())],
    verification: { status: "not_verified", flaky: false, stale: false },
  });
  requirement.verification = { passing: 0, failing: 1, notVerified: 1, noTest: 1 };
  projection.capabilities[0].features[0].verification = { passing: 0, failing: 1, notVerified: 1, noTest: 1 };
  projection.testResults = {
    received: true,
    runCount: 3,
    folder: "test-events",
    unreadableLines: 0,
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
    unreachable.results.lastResult = result({ commitsAgo: null, branch: null, commit: "abcdef1234567890abcdef1234567890abcdef12" });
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

  it("shows a test with no result as never run and its acceptance criterion as not yet verified [TEST-115]", () => {
    const details = renderAndSelect(projectionWithResults(), "TEST-004");
    const badge = fact(details, "Last result").querySelector('[data-result="never_run"]')!;
    expect(visibleText(badge)).toBe("Never run");
    expect(badge.className).toContain("pf-badge--result-never_run");
    expect(fact(details, "Last result").querySelector('[data-result="passed"], [data-result="failed"]')).toBeNull();

    const treeRow = document.querySelector('.pf-review__tree [data-entity-id="AC-003"] > .pf-tree__row')!;
    const verification = treeRow.querySelector('[data-verification="not_verified"]')!;
    expect(verification.textContent).toBe("Not yet verified");
    expect(tooltipOf(verification)).toBe(VERIFICATION_DESCRIPTIONS.not_verified);
  });

  it("shows an acceptance criterion with no linked tests as having no test, distinct from not yet verified [TEST-116]", () => {
    renderAndSelect(projectionWithResults(), "AC-002");
    const row = document.querySelector('.pf-review__tree [data-entity-id="AC-002"] > .pf-tree__row')!;
    const badge = row.querySelector("[data-verification]")!;
    expect(badge.getAttribute("data-verification")).toBe("no_test");
    expect(badge.textContent).toBe("No test linked");
    expect(tooltipOf(badge)).toBe(VERIFICATION_DESCRIPTIONS.no_test);
    expect(VERIFICATION_DESCRIPTIONS.no_test).not.toBe(VERIFICATION_DESCRIPTIONS.not_verified);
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

  it("shows counts of acceptance criteria by state for requirements and features, not a percentage [TEST-118]", () => {
    for (const id of ["REQ-001", "FEAT-001"]) {
      const details = renderAndSelect(projectionWithResults(), id);
      const counts = fact(details, "Acceptance criteria");
      expect(counts.textContent).toBe("0 passing · 1 failing · 1 not yet verified · 1 no test linked");
      expect(details.textContent).not.toContain("%");
      cleanup();
    }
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

  describe("derived verified status", () => {
    const VERIFIED_MEANING = "Implemented, and every one of its acceptance criteria is passing according to the latest test results.";

    function projectionWithFeature(options: { verified: boolean; flaky?: boolean }): ProjectionViewModel {
      const projection = projectionWithResults();
      projection.glossary.featureStatuses.implemented = "Built, with test scenarios for its acceptance criteria.";
      projection.glossary.featureStatuses.verified = VERIFIED_MEANING;
      const feature = projection.capabilities[0].features[0];
      feature.status = "implemented";
      feature.verified = options.verified;
      feature.verifiedFlaky = options.flaky ?? false;
      return projection;
    }

    function featureStatusPill(): Element {
      const row = document.querySelector('.pf-review__tree [data-entity-id="FEAT-001"] > .pf-tree__row')!;
      return row.querySelector(".pf-badge--status")!;
    }

    it("shows a verified feature as Verified with an explanation, and still shows its recorded status [TEST-128]", () => {
      const details = renderAndSelect(projectionWithFeature({ verified: true }), "FEAT-001");

      expect(visibleText(featureStatusPill())).toBe("Verified");
      expect(tooltipOf(featureStatusPill())).toBe(VERIFIED_MEANING);
      expect(visibleText(fact(details, "Status"))).toBe("Verified");
      expect(visibleText(fact(details, "Recorded status"))).toBe("Implemented");
    });

    it("shows an implemented feature that is not verified as Implemented [TEST-129]", () => {
      const details = renderAndSelect(projectionWithFeature({ verified: false }), "FEAT-001");

      expect(visibleText(featureStatusPill())).toBe("Implemented");
      expect(visibleText(fact(details, "Status"))).toBe("Implemented");
      expect(within(details).queryByText("Recorded status")).toBeNull();
    });

    it("shows a Flaky label next to Verified when a verified feature relies on a flaky pass [TEST-130]", () => {
      const details = renderAndSelect(projectionWithFeature({ verified: true, flaky: true }), "FEAT-001");

      const row = document.querySelector('.pf-review__tree [data-entity-id="FEAT-001"] > .pf-tree__row')!;
      expect(row.querySelector('[data-flag="flaky"]')).not.toBeNull();
      expect(visibleText(fact(details, "Status"))).toBe("Verified Flaky");
      expect(tooltipOf(fact(details, "Status").querySelector('[data-flag="flaky"]')!)).toBe(TEST_RESULT_DESCRIPTIONS.flaky);

      cleanup();
      renderAndSelect(projectionWithFeature({ verified: true }), "FEAT-001");
      expect(document.querySelector('.pf-review__tree [data-entity-id="FEAT-001"] > .pf-tree__row [data-flag="flaky"]')).toBeNull();
    });
  });
});
