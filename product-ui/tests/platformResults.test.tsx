// @vitest-environment jsdom
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { changeTest } from "../../product-tools/src/commands/changeTest.js";
import { createTest } from "../../product-tools/src/commands/createTest.js";
import { runFetchTestResults } from "../../product-tools/src/commands/fetchTestResults.js";
import type { ProjectionViewModel } from "../src/contract/projectionViewModel.js";
import { ProductModelView } from "../src/renderer/index.js";
import { loadProjection } from "../src/server/reviewServer.js";
import { createFeatureWithRequirement } from "../../product-tools/tests/helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

/** A repository with one feature, one acceptance criterion (AC-001) and test scenarios TEST-001 onwards. */
async function repository(testCount = 1, config?: unknown) {
  const root = await mkdtemp(path.join(os.tmpdir(), "platform-results-"));
  tempDirs.push(root);
  const eventsRoot = path.join(root, "product-events");
  const common = { eventsRoot, modelRoot: path.join(root, "product-model") };
  await createProduct({ ...common, name: "Example", description: "Example product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "Export", description: "Export documents.", occurredAt: "2026-06-01T09:01:00.000Z" });
  await createFeatureWithRequirement({
    ...common,
    capabilityId: "CAP-001",
    name: "Export to Markdown",
    description: "Exports requirements as Markdown.",
    requirementDescription: "The system shall export requirements as Markdown.",
    acceptanceCriterionTexts: ["Given requirements, when exported, then Markdown is returned."],
    occurredAt: "2026-06-01T09:02:00.000Z",
  });
  for (let index = 1; index <= testCount; index += 1) {
    await createTest({ ...common, acceptanceCriterionId: "AC-001", description: `Export and check, part ${index}.`, occurredAt: "2026-06-01T09:03:00.000Z" });
  }
  const testEventsDir = path.join(root, "test-events");
  await mkdir(testEventsDir);
  if (config) {
    await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify(config), "utf8");
  }
  return { root, eventsRoot, testEventsDir };
}

async function writeRun(testEventsDir: string, runId: string, at: string, status: "passed" | "failed" | "skipped", os: string | null, folder = testEventsDir, testId = "TEST-001") {
  let sequence = 0;
  let time = Date.parse(at);
  const line = (body: Record<string, unknown>) =>
    JSON.stringify({ schema_version: 1, run_id: runId, sequence: ++sequence, occurred_at: new Date((time += 1000)).toISOString(), ...body });
  const platform = os ? { platform: { os, arch: "x64", runtime: "node", runtime_version: "24.0.0" } } : {};
  await mkdir(folder, { recursive: true });
  await writeFile(
    path.join(folder, `${runId}.jsonl`),
    [
      line({ type: "run_started", commit: null, branch: "main", dirty: false, source: "ci", ...platform }),
      line({ type: "test_started", test_id: testId }),
      line({ type: "test_finished", test_id: testId, status, duration_ms: 5, ...(status === "failed" ? { message: "Headings were lost" } : {}) }),
      line({ type: "run_finished" }),
    ].join("\n") + "\n",
    "utf8",
  );
}

async function projectionOf(eventsRoot: string): Promise<ProjectionViewModel> {
  const response = await loadProjection(eventsRoot);
  if (response.status !== "ok") {
    throw new Error(`Expected a projection, got ${JSON.stringify(response.errors)}`);
  }
  return response.projection;
}

const row = (id: string) => document.querySelector<HTMLElement>(`.pf-review__tree [data-entity-id="${id}"] > .pf-tree__row`)!;

/** The platforms a tree row shows results for, in order, with null for a result without a platform. */
function platformsIn(element: HTMLElement): Array<string | null> {
  return [...element.querySelectorAll(".pf-platform-status")].map((entry) => entry.getAttribute("data-platform"));
}

/** The text of an element without its tooltips, as a screen reader would read it. */
function spokenText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[role="tooltip"]').forEach((tooltip) => tooltip.remove());
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function expandAll(): void {
  for (const id of ["FEAT-001", "REQ-001", "AC-001"]) {
    const expandable = screen.queryByRole("button", { name: `Expand ${id}` });
    if (expandable) fireEvent.click(expandable);
  }
}

describe("test results by platform in the review UI", () => {
  it("shows one icon per declared platform on every node, in the configuration's order, coloured by its tests' passes [TEST-227]", async () => {
    const { eventsRoot, testEventsDir } = await repository(1, { testResults: { platforms: ["windows", "linux"] } });
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "failed", "linux");
    await writeRun(testEventsDir, "run-windows", "2026-06-03T09:00:00Z", "passed", "windows");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
    expandAll();
    for (const id of ["CAP-001", "FEAT-001", "REQ-001", "AC-001", "TEST-001"]) {
      const entries = [...row(id).querySelectorAll<HTMLElement>(".pf-platform-status")];
      expect(entries.map((entry) => [entry.getAttribute("data-platform"), entry.getAttribute("data-status")]), id).toEqual([["windows", "all_passed"], ["linux", "none_passed"]]);
      expect(entries[0].querySelector('[data-platform-icon="windows"] svg'), id).not.toBeNull();
      expect(entries[1].querySelector('[data-platform-icon="linux"] svg'), id).not.toBeNull();
      expect(spokenText(entries[0]), id).toBe(id === "TEST-001" ? "Windows: passed" : "Windows: 1 of 1 test passed");
    }
    const header = screen.getByLabelText("Projection summary");
    expect([...header.querySelectorAll(".pf-platform-status")].map((entry) => entry.getAttribute("data-platform"))).toEqual(["windows", "linux"]);
    // No numbers on screen: they are only for tooltips and screen readers.
    const onScreen = document.body.cloneNode(true) as HTMLElement;
    onScreen.querySelectorAll('[role="tooltip"], .pf-visually-hidden').forEach((hidden) => hidden.remove());
    expect(onScreen.textContent).not.toMatch(/\d+ of \d+/);
  });

  it("without declared platforms, shows icons only for the platforms that ran each node's tests, and Never run in red where none did [TEST-228]", async () => {
    const { eventsRoot, testEventsDir } = await repository(3);
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "passed", "linux", testEventsDir, "TEST-001");
    await writeRun(testEventsDir, "run-windows", "2026-06-03T09:00:00Z", "passed", "windows", testEventsDir, "TEST-002");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
    expandAll();
    expect(platformsIn(row("TEST-001"))).toEqual(["linux"]);
    expect(platformsIn(row("TEST-002"))).toEqual(["windows"]);
    expect(platformsIn(row("TEST-003"))).toEqual([]);
    const neverRun = row("TEST-003").querySelector('[data-test-status="never_run"]')!;
    expect(spokenText(neverRun)).toBe("Never run");
    expect(neverRun.className).toContain("pf-badge--test-status-never_run_anywhere");
    // Every test of the requirement counts on each platform: one of three passed on each.
    const requirement = [...row("REQ-001").querySelectorAll<HTMLElement>(".pf-platform-status")];
    expect(requirement.map((entry) => [entry.getAttribute("data-platform"), entry.getAttribute("data-status")])).toEqual([["linux", "some_passed"], ["windows", "some_passed"]]);
    expect(spokenText(requirement[0])).toBe("Linux: 1 of 3 tests passed");
  });

  it("counts an imported run like a local one and names the source it came from [TEST-238]", async () => {
    const { root, eventsRoot } = await repository(1, { testResults: { sources: [{ name: "shared", type: "folder", path: "downloads" }] } });
    await writeRun(path.join(root, "downloads"), "run-shared", "2026-06-02T09:00:00Z", "passed", "linux");
    expect(await runFetchTestResults([], { cwd: root, log: () => undefined })).toBe(0);

    const projection = await projectionOf(eventsRoot);
    expect(projection.testResults.runCount).toBe(1);
    const test = projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0].tests[0];
    expect(test.testStatus.platforms.map((entry) => [entry.platform, entry.status])).toEqual([["linux", "all_passed"]]);
    expect(test.results[0].lastResult).toMatchObject({ runId: "run-shared", importedFrom: "shared" });

    render(<ProductModelView projection={projection} defaultSelectedId="TEST-001" />);
    expect(screen.getByLabelText("Entity details").textContent).toContain("from shared");
  });

  it("shows each platform's own colour on every node above a test [TEST-232]", async () => {
    const { eventsRoot, testEventsDir } = await repository(1, { testResults: { platforms: ["linux", "windows"] } });
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "failed", "linux");
    await writeRun(testEventsDir, "run-windows", "2026-06-03T09:00:00Z", "passed", "windows");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
    expandAll();
    for (const id of ["CAP-001", "FEAT-001", "REQ-001", "AC-001"]) {
      const statuses = [...row(id).querySelectorAll(".pf-platform-status")].map((entry) => [entry.getAttribute("data-platform"), entry.getAttribute("data-status")]);
      expect(statuses, id).toEqual([["linux", "none_passed"], ["windows", "all_passed"]]);
    }
    const header = screen.getByLabelText("Projection summary");
    expect([...header.querySelectorAll(".pf-platform-status")].map((entry) => spokenText(entry))).toEqual(["Linux: 0 of 1 test passed", "Windows: 1 of 1 test passed"]);
  });

  describe("tests that do not apply to a platform", () => {
    async function excludeFromWindows(root: string, testId: string) {
      await changeTest({ testId, excludedPlatforms: ["windows"], occurredAt: "2026-06-01T09:30:00.000Z", eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") });
    }

    it("shows a test excluded from Windows as not applicable there, not as skipped or never run [TEST-254]", async () => {
      const { root, eventsRoot, testEventsDir } = await repository(1, { testResults: { platforms: ["linux", "windows"] } });
      await excludeFromWindows(root, "TEST-001");
      await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "passed", "linux");
      await writeRun(testEventsDir, "run-windows", "2026-06-02T10:00:00Z", "skipped", "windows");

      render(<ProductModelView projection={await projectionOf(eventsRoot)} defaultSelectedId="TEST-001" />);
      expandAll();
      const icon = row("TEST-001").querySelector<HTMLElement>('.pf-platform-status[data-platform="windows"]')!;
      expect(icon.getAttribute("data-status")).toBe("not_applicable");
      expect(spokenText(icon)).toBe("Windows: not applicable");
      expect(icon.closest(".pf-tooltip__trigger")?.getAttribute("aria-describedby")).toBeTruthy();
      const tooltip = document.getElementById(icon.closest(".pf-tooltip__trigger")!.getAttribute("aria-describedby")!)!;
      expect(tooltip.textContent).toContain("does not apply to Windows");

      const details = screen.getByLabelText("Entity details");
      const excluded = within(details).getByText("Excluded from", { selector: "dt" }).nextElementSibling!;
      expect(excluded.textContent).toBe("Windows");
      const windowsLine = details.querySelector('.pf-result[data-platform="windows"]')!;
      expect(spokenText(windowsLine)).toBe("Windows: Not applicable");
      expect(windowsLine.textContent).not.toMatch(/Skipped|Never run/);
    });

    it("counts tests that do not apply to a platform separately in the icon's tooltip [TEST-255]", async () => {
      const { root, eventsRoot, testEventsDir } = await repository(3, { testResults: { platforms: ["windows"] } });
      await excludeFromWindows(root, "TEST-003");
      for (const testId of ["TEST-001", "TEST-002", "TEST-003"]) {
        await writeRun(testEventsDir, `run-${testId}`, "2026-06-02T09:00:00Z", testId === "TEST-003" ? "skipped" : "passed", "windows", testEventsDir, testId);
      }

      render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
      const icon = row("FEAT-001").querySelector<HTMLElement>('.pf-platform-status[data-platform="windows"]')!;
      expect(icon.getAttribute("data-status")).toBe("all_passed");
      const tooltip = document.getElementById(icon.closest(".pf-tooltip__trigger")!.getAttribute("aria-describedby")!)!;
      expect(tooltip.textContent).toBe("Windows: 2 of 2 tests passed. 1 not applicable.");
    });
  });
});
