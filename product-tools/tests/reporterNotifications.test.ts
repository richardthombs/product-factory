import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PUBLISH_TIMEOUT_MS } from "../src/notifications/publish.js";
import { ProductTestReporter } from "../src/testResults/vitestReporter.js";
import { runReporterProject, writeReporterProject } from "./helpers/reporterProject.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("test reporter notifications", () => {
  it("does not hold up or fail a test run when no hub is listening [TEST-218]", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "reporter-no-hub-"));
    tempDirs.push(root);

    // A real run in another repository, with nothing listening on its channel.
    await writeReporterProject(root, 'it("passes [TEST-001]", () => { expect(1).toBe(1); });\n');
    const run = await runReporterProject(root);
    expect(run.status, run.output).toBe(0);
    expect(await readdir(path.join(root, "test-events"))).toHaveLength(1);

    // The time the reporter spends notifying at the end of a run.
    const reporter = new ProductTestReporter({ eventsDir: path.join(root, "timed"), git: { commit: null, branch: null, dirty: false }, source: "local" });
    reporter.onInit({ config: { root } } as Parameters<ProductTestReporter["onInit"]>[0]);
    reporter.onTestRunStart([]);
    const started = performance.now();
    await reporter.onTestRunEnd([]);
    expect(performance.now() - started).toBeLessThanOrEqual(PUBLISH_TIMEOUT_MS);
  });
});
