// @vitest-environment jsdom
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { createTest } from "../../product-tools/src/commands/createTest.js";
import { runFetchTestResults } from "../../product-tools/src/commands/fetchTestResults.js";
import type { ProjectionViewModel } from "../src/contract/projectionViewModel.js";
import { ProductModelView } from "../src/renderer/index.js";
import { loadProjection } from "../src/server/reviewServer.js";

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
  await createFeature({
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
  it("shows one result per declared platform on every node, in the configuration's order, each with its icon [TEST-227]", async () => {
    const { eventsRoot, testEventsDir } = await repository(1, { testResults: { platforms: ["windows", "linux"] } });
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "failed", "linux");
    await writeRun(testEventsDir, "run-windows", "2026-06-03T09:00:00Z", "passed", "windows");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
    expandAll();
    for (const id of ["CAP-001", "FEAT-001", "REQ-001", "AC-001", "TEST-001"]) {
      const entries = [...row(id).querySelectorAll<HTMLElement>(".pf-platform-status")];
      expect(entries.map((entry) => entry.getAttribute("data-platform")), id).toEqual(["windows", "linux"]);
      expect(entries[0].querySelector('[data-platform-icon="windows"] svg'), id).not.toBeNull();
      expect(entries[1].querySelector('[data-platform-icon="linux"] svg'), id).not.toBeNull();
      expect(spokenText(entries[0]), id).toBe("Windows: Passed");
      expect(spokenText(entries[1]), id).toBe("Linux: Failed");
    }
    const summary = screen.getByLabelText("Projection summary");
    expect([...summary.querySelectorAll(".pf-counts-by-platform__row[data-platform]")].map((entry) => entry.getAttribute("data-platform"))).toEqual(["windows", "linux"]);
  });

  it("without declared platforms, shows only the platforms that ran each node's tests, and Never run without a platform [TEST-228]", async () => {
    const { eventsRoot, testEventsDir } = await repository(3);
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "passed", "linux", testEventsDir, "TEST-001");
    await writeRun(testEventsDir, "run-windows", "2026-06-03T09:00:00Z", "passed", "windows", testEventsDir, "TEST-002");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
    expandAll();
    expect(platformsIn(row("TEST-001"))).toEqual(["linux"]);
    expect(platformsIn(row("TEST-002"))).toEqual(["windows"]);
    expect(platformsIn(row("TEST-003"))).toEqual([null]);
    expect(spokenText(row("TEST-003").querySelector(".pf-platform-status")!)).toBe("Never run");
    expect(row("TEST-003").querySelector("[data-platform-icon]")).toBeNull();
    expect(platformsIn(row("REQ-001"))).toEqual(["linux", "windows", null]);
  });

  it("counts an imported run like a local one and names the source it came from [TEST-238]", async () => {
    const { root, eventsRoot } = await repository(1, { testResults: { sources: [{ name: "shared", type: "folder", path: "downloads" }] } });
    await writeRun(path.join(root, "downloads"), "run-shared", "2026-06-02T09:00:00Z", "passed", "linux");
    expect(await runFetchTestResults([], { cwd: root, log: () => undefined })).toBe(0);

    const projection = await projectionOf(eventsRoot);
    expect(projection.testResults.runCount).toBe(1);
    const test = projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0].tests[0];
    expect(test.testStatus.platforms.map((entry) => [entry.platform, entry.result])).toEqual([["linux", "passed"]]);
    expect(test.results[0].lastResult).toMatchObject({ runId: "run-shared", importedFrom: "shared" });

    render(<ProductModelView projection={projection} defaultSelectedId="TEST-001" />);
    expect(screen.getByLabelText("Entity details").textContent).toContain("from shared");
  });

  it("shows each platform's own result on every node above a test [TEST-232]", async () => {
    const { eventsRoot, testEventsDir } = await repository(1, { testResults: { platforms: ["linux", "windows"] } });
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "failed", "linux");
    await writeRun(testEventsDir, "run-windows", "2026-06-03T09:00:00Z", "passed", "windows");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
    expandAll();
    for (const id of ["CAP-001", "FEAT-001", "REQ-001", "AC-001"]) {
      const results = [...row(id).querySelectorAll(".pf-platform-status")].map((entry) => spokenText(entry));
      expect(results, id).toEqual(["Linux: Failed", "Windows: Passed"]);
    }
    expect(spokenText(screen.getByLabelText("Projection summary"))).toContain("Linux: Failed Windows: Passed");
  });
});
