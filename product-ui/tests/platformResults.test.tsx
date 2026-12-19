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

/** A repository with one feature, one acceptance criterion (AC-001) and one test scenario (TEST-001). */
async function repository() {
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
  await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "Export and check.", occurredAt: "2026-06-01T09:03:00.000Z" });
  const testEventsDir = path.join(root, "test-events");
  await mkdir(testEventsDir);
  return { root, eventsRoot, testEventsDir };
}

async function writeRun(testEventsDir: string, runId: string, at: string, status: "passed" | "failed" | "skipped", os: string | null, folder = testEventsDir) {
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
      line({ type: "test_started", test_id: "TEST-001" }),
      line({ type: "test_finished", test_id: "TEST-001", status, duration_ms: 5, ...(status === "failed" ? { message: "Headings were lost" } : {}) }),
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

describe("test results by platform in the review UI", () => {
  it("lists each platform's latest result in a test's details [TEST-227]", async () => {
    const { eventsRoot, testEventsDir } = await repository();
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "failed", "linux");
    await writeRun(testEventsDir, "run-windows", "2026-06-03T09:00:00Z", "passed", "windows");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} defaultSelectedId="TEST-001" />);
    const list = screen.getByRole("list", { name: "Results by platform" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-platform"))).toEqual(["linux", "windows"]);
    expect(items[0].textContent).toMatch(/^Linux\s+Failed/);
    expect(items[1].textContent).toMatch(/^Windows\s+Passed/);
  });

  it("shows no platform names when every result came from one platform [TEST-228]", async () => {
    const { eventsRoot, testEventsDir } = await repository();
    await writeRun(testEventsDir, "run-1", "2026-06-02T09:00:00Z", "passed", "linux");
    await writeRun(testEventsDir, "run-2", "2026-06-03T09:00:00Z", "skipped", "linux");

    const projection = await projectionOf(eventsRoot);
    expect(projection.testResults.platforms).toEqual(["linux"]);
    render(<ProductModelView projection={projection} defaultSelectedId="TEST-001" />);

    expect(screen.queryByRole("list", { name: "Results by platform" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Linux|Windows|macOS/);
    const skipped = [...document.querySelectorAll('[data-flag="skipped"]')].map((pill) => pill.textContent);
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped.every((label) => label === "Skipped" || label?.startsWith("Skipped since"))).toBe(true);
  });

  it("counts an imported run like a local one and names the source it came from [TEST-238]", async () => {
    const { root, eventsRoot } = await repository();
    await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify({ testResults: { sources: [{ name: "shared", type: "folder", path: "downloads" }] } }), "utf8");
    await writeRun(path.join(root, "downloads"), "run-shared", "2026-06-02T09:00:00Z", "passed", "linux");
    expect(await runFetchTestResults([], { cwd: root, log: () => undefined })).toBe(0);

    const projection = await projectionOf(eventsRoot);
    expect(projection.testResults.runCount).toBe(1);
    const test = projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0].tests[0];
    expect(test.testStatus.status).toBe("passed");
    expect(test.results.lastResult).toMatchObject({ runId: "run-shared", importedFrom: "shared" });

    render(<ProductModelView projection={projection} defaultSelectedId="TEST-001" />);
    expect(screen.getByLabelText("Entity details").textContent).toContain("from shared");
  });

  it("shows the Not run on label on every node of the tree above the test [TEST-232]", async () => {
    const { root, eventsRoot, testEventsDir } = await repository();
    await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify({ testResults: { platforms: ["linux", "windows"] } }), "utf8");
    await writeRun(testEventsDir, "run-linux", "2026-06-02T09:00:00Z", "passed", "linux");

    render(<ProductModelView projection={await projectionOf(eventsRoot)} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand FEAT-001" }));
    for (const id of ["CAP-001", "FEAT-001", "REQ-001", "AC-001", "TEST-001"]) {
      const expandable = screen.queryByRole("button", { name: `Expand ${id}` });
      if (expandable) fireEvent.click(expandable);
      expect(row(id)?.textContent, id).toContain("Not run on Windows");
    }
    expect(screen.getByLabelText("Projection summary").textContent).toContain("Not run on Windows");
  });
});
