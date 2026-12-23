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
import { createProjectionFixture, neverRun, nodeStatus, onPlatform, testStatus } from "./fixtures/projectionFixture.js";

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

/** A test's status on Linux follows from its latest outcome, as the server would work it out. */
function statusFromResults([testResults]: PlatformResultsView[]) {
  const outcome = testResults.skippedSince ? "skipped" : testResults.lastResult?.status ?? "never_run";
  const counts = { passed: { passed: 1 }, failed: { failed: 1 }, incomplete: { incomplete: 1 }, skipped: { skipped: 1 }, never_run: { neverRun: 1 } }[outcome];
  return nodeStatus("covered", [onPlatform("linux", counts)]);
}

function test(id: string, description: string | null, testResults: PlatformResultsView[]): TestView {
  return { kind: "test", id, description, filePath: null, testName: null, excludedPlatforms: [], deprecatedReason: null, revision: null, changes: [], results: testResults, testStatus: statusFromResults(testResults) };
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
  // On Linux: TEST-001 and TEST-003 passed, TEST-002 failed, TEST-005 skipped, TEST-006 incomplete.
  ac001.testStatus = nodeStatus("covered", [onPlatform("linux", { passed: 2, failed: 1, skipped: 1, incomplete: 1 })]);
  ac002.testStatus = testStatus("no_tests");
  requirement.acceptanceCriteria.push({
    kind: "acceptance_criterion",
    id: "AC-003",
    text: "Given a large export, when it runs, then it completes.",
    deprecatedReason: null,
    revision: null,
    changes: [],
    tests: [test("TEST-004", "Export a large requirement set.", neverRun())],
    testStatus: nodeStatus("covered", [onPlatform("linux", { neverRun: 1 })]),
  });
  for (const node of [requirement, projection.capabilities[0].features[0], projection.capabilities[0], projection.product]) {
    node.testStatus = nodeStatus("partial_coverage", [onPlatform("linux", { passed: 2, failed: 1, skipped: 1, incomplete: 1, neverRun: 1 })]);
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

/** Text shown on screen: no tooltips and nothing only for screen readers. */
function onScreenText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[role="tooltip"], .pf-visually-hidden').forEach((hidden) => hidden.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A tree row's icon for a platform. */
function platformIcon(id: string, platform: string): HTMLElement {
  return document.querySelector<HTMLElement>(`.pf-review__tree [data-entity-id="${id}"] > .pf-tree__row .pf-platform-status[data-platform="${platform}"]`)!;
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

  it("shows a red platform icon, saying never run, for a test with no result and its acceptance criterion [TEST-115]", () => {
    const details = renderAndSelect(projectionWithResults(), "TEST-004");
    const badge = fact(details, "Last result").querySelector('[data-result="never_run"]')!;
    expect(visibleText(badge)).toBe("Never run");
    expect(fact(details, "Last result").querySelector('[data-result="passed"], [data-result="failed"]')).toBeNull();

    const testIcon = platformIcon("TEST-004", "linux");
    expect(testIcon.getAttribute("data-status")).toBe("none_passed");
    expect(visibleText(testIcon)).toBe("Linux: never run");
    expect(tooltipOf(testIcon)).toContain("never run");
    const criterionIcon = platformIcon("AC-003", "linux");
    expect(criterionIcon.getAttribute("data-status")).toBe("none_passed");
    expect(tooltipOf(criterionIcon)).toContain("1 never run");
    expect(colourRuleFor("pf-platform-status--none_passed")).toContain("#cf222e");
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

  it("shows no counts on the page, only in each platform icon's tooltip [TEST-118]", () => {
    const projection = projectionWithResults();
    const nodes = [projection.capabilities[0].features[0].requirements[0], projection.capabilities[0].features[0], projection.capabilities[0], projection.product];
    for (const node of nodes) {
      node.testStatus = nodeStatus("partial_coverage", [onPlatform("linux", { passed: 2, failed: 1 }), onPlatform("windows", { passed: 3 })]);
    }
    render(<ProductModelView projection={projection} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
    for (const id of ["REQ-001", "FEAT-001", "CAP-001"]) {
      expect(tooltipOf(platformIcon(id, "linux")), id).toContain("Linux: 2 of 3 tests passed");
      expect(tooltipOf(platformIcon(id, "windows")), id).toContain("Windows: 3 of 3 tests passed");
    }
    const summary = screen.getByLabelText("Projection summary");
    expect(tooltipOf(summary.querySelector('.pf-platform-status[data-platform="linux"]')!)).toContain("Linux: 2 of 3 tests passed");
    // Nothing on screen counts tests or gives a percentage.
    expect(onScreenText(document.body)).not.toMatch(/\d+ (of|passed|failed)|%/);
  });

  it("shows a feature's or capability's recorded status followed by its platform icons, each explained [TEST-132]", () => {
    renderAndSelect(projectionWithResults(), "FEAT-001");
    for (const id of ["FEAT-001", "CAP-001"]) {
      const row = document.querySelector(`.pf-review__tree [data-entity-id="${id}"] > .pf-tree__row`)!;
      const status = row.querySelector(".pf-badge--status")!;
      const icon = platformIcon(id, "linux");
      expect(tooltipOf(status), id).toBeTruthy();
      expect(status.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_FOLLOWING, id).toBeTruthy();
      expect(tooltipOf(icon), id).toContain("Linux: 2 of 6 tests passed");
    }
  });

  it("shows only platform icons for tests, acceptance criteria and requirements [TEST-133]", () => {
    renderAndSelect(projectionWithResults(), "FEAT-001");
    for (const id of ["TEST-001", "AC-001", "REQ-001"]) {
      const row = document.querySelector(`.pf-review__tree [data-entity-id="${id}"] > .pf-tree__row`)!;
      expect(row.querySelector(".pf-badge--status"), id).toBeNull();
      expect(row.querySelectorAll(".pf-platform-status"), id).toHaveLength(1);
    }
    const testIcon = platformIcon("TEST-001", "linux");
    expect(testIcon.getAttribute("data-status")).toBe("all_passed");
    expect(visibleText(testIcon)).toBe("Linux: passed");
    expect(tooltipOf(testIcon)).toContain(TEST_RESULT_DESCRIPTIONS.passed);
  });

  it("shows the product's test status in the header [TEST-134]", () => {
    render(<ProductModelView projection={projectionWithResults()} />);
    const summary = screen.getByLabelText("Projection summary");
    const status = within(summary).getByText("Test status", { selector: "dt" }).nextElementSibling!;
    expect(status.querySelector('[data-test-status="partial_coverage"]')).not.toBeNull();
    expect(status.querySelector('.pf-platform-status[data-platform="linux"]')!.getAttribute("data-status")).toBe("some_passed");
  });

  it("explains each platform icon in a tooltip and to screen readers, with no number on the page [TEST-135]", () => {
    renderAndSelect(projectionWithResults(), "FEAT-001");
    const icon = platformIcon("REQ-001", "linux");
    expect(icon.getAttribute("data-status")).toBe("some_passed");
    expect(icon.querySelector(".pf-visually-hidden")!.textContent).toBe("Linux: 2 of 6 tests passed");
    expect(tooltipOf(icon)).toBe("Linux: 2 of 6 tests passed. 1 failed, 1 incomplete, 1 skipped, 1 never run.");
    expect(icon.querySelector('[data-platform-icon="linux"] svg')).not.toBeNull();
    const row = document.querySelector('.pf-review__tree [data-entity-id="REQ-001"] > .pf-tree__row .pf-test-status')!;
    expect(onScreenText(row)).toBe("Partial coverage");
    expect(colourRuleFor("pf-platform-status--some_passed")).toContain("#bf8700");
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
    function projectionWithFeature(platforms: ReturnType<typeof onPlatform>[]): ProjectionViewModel {
      const projection = projectionWithResults();
      projection.glossary.featureStatuses.implemented = "Built, with test scenarios for its acceptance criteria.";
      const feature = projection.capabilities[0].features[0];
      feature.status = "implemented";
      feature.testStatus = nodeStatus("covered", platforms);
      return projection;
    }

    function featureRow(): Element {
      return document.querySelector('.pf-review__tree [data-entity-id="FEAT-001"] > .pf-tree__row')!;
    }

    it("shows an implemented feature whose tests all passed as Implemented followed by green platform icons, with no Verified badge [TEST-128]", () => {
      const details = renderAndSelect(projectionWithFeature([onPlatform("linux", { passed: 3 }), onPlatform("windows", { passed: 3 })]), "FEAT-001");

      expect([...featureRow().querySelectorAll(".pf-badge")].map((pill) => visibleText(pill))).toEqual(["Implemented"]);
      expect(tooltipOf(featureRow().querySelector(".pf-badge")!)).toBe("Built, with test scenarios for its acceptance criteria.");
      const icons = [...featureRow().querySelectorAll(".pf-platform-status")];
      expect(icons.map((icon) => [icon.getAttribute("data-platform"), icon.getAttribute("data-status")])).toEqual([["linux", "all_passed"], ["windows", "all_passed"]]);
      expect(icons.every((icon) => tooltipOf(icon))).toBe(true);
      expect(visibleText(fact(details, "Status"))).toBe("Implemented");
      expect(document.body.textContent).not.toContain("Verified");
      expect(colourRuleFor("pf-platform-status--all_passed")).toContain("#1a7f37");
    });

    it("shows an implemented feature with some or no tests passed on a platform as Implemented followed by a yellow or red icon [TEST-129]", () => {
      renderAndSelect(projectionWithFeature([onPlatform("linux", { passed: 2, failed: 1 }), onPlatform("windows", { failed: 3 })]), "FEAT-001");

      const icons = [...featureRow().querySelectorAll(".pf-platform-status")];
      expect(icons.map((icon) => icon.getAttribute("data-status"))).toEqual(["some_passed", "none_passed"]);
    });

    it("shows Implemented followed by one icon for each platform, and no combined badge [TEST-130]", () => {
      const details = renderAndSelect(projectionWithFeature([onPlatform("linux", { passed: 3 }), onPlatform("windows", { failed: 3 })]), "FEAT-001");

      expect([...featureRow().querySelectorAll(".pf-badge")].map((pill) => visibleText(pill))).toEqual(["Implemented"]);
      expect([...featureRow().querySelectorAll(".pf-platform-status")].map((icon) => visibleText(icon))).toEqual([
        "Linux: 3 of 3 tests passed",
        "Windows: 0 of 3 tests passed",
      ]);
      expect(onScreenText(fact(details, "Test status"))).toBe("");
    });
  });
});

describe("results that need a re-run", () => {
  it("labels an invalidated result Needs re-run, not Failed, and colours its platform icon as not failed [TEST-453]", () => {
    const projection = createProjectionFixture();
    const ac001 = projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0];
    const invalidated = { at: ago(1), productEventId: "EVT-20260601-0099" };
    ac001.tests[0].results = [
      { ...neverRun()[0], platform: "linux", lastResult: result({ status: "failed", platform: "linux", message: "old failure" }), failingSince: ago(72), invalidated },
      { ...neverRun()[0], platform: "windows", lastResult: result({ platform: "windows" }), lastPassed: result({ platform: "windows" }), invalidated },
    ];
    ac001.tests[0].testStatus = nodeStatus("covered", [onPlatform("linux", { needsRerun: 1 }), onPlatform("windows", { needsRerun: 1 })]);
    projection.testResults = { ...projection.testResults, received: true, runCount: 2, recordedPlatforms: ["linux", "windows"] };

    const details = renderAndSelect(projection, "TEST-001");

    const badges = [...details.querySelectorAll<HTMLElement>("[data-result]")];
    expect(badges.map((badge) => [badge.closest("[data-platform]")?.getAttribute("data-platform"), badge.dataset.result, badge.textContent])).toEqual([
      ["linux", "needs_rerun", "Linux: Needs re-run"],
      ["windows", "needs_rerun", "Windows: Needs re-run"],
    ]);
    expect(tooltipOf(badges[0])).toContain(TEST_RESULT_DESCRIPTIONS.needs_rerun);
    expect(details.textContent).not.toMatch(/Failed|Failing/);
    expect(details.textContent).not.toContain("old failure");
    // The tree row shows the test's platform icons.
    const icons = [...document.querySelectorAll<HTMLElement>('.pf-review__tree [data-entity-id="TEST-001"] .pf-platform-status')];
    expect(icons.map((icon) => [icon.dataset.platform, icon.dataset.outcome, icon.className.includes("pf-platform-status--none_passed")])).toEqual([
      ["linux", "needs_rerun", false],
      ["windows", "needs_rerun", false],
    ]);
    expect(tooltipOf(icons[0])).toContain("Linux: needs re-run");
  });
});