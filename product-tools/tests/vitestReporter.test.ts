import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TestFinishedEvent, TestResultEvent } from "../src/testResults/events.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { markedTestIds } from "../src/testResults/vitestReporter.js";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
let eventsDir: string;
let events: TestResultEvent[];

// Runs the fixture tests once, in a separate vitest process, and reads what the reporter wrote.
beforeAll(async () => {
  eventsDir = await mkdtemp(path.join(os.tmpdir(), "vitest-reporter-"));
  // Without blocking this worker, which vitest would otherwise time out while the fixture run lasts.
  const run = await new Promise<{ status: number; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [path.join(repoRoot, "node_modules", "vitest", "vitest.mjs"), "run", "--config", "product-tools/tests/fixtures/vitest-reporter/vitest.config.ts"],
      { cwd: repoRoot, env: { ...process.env, PRODUCT_TEST_EVENTS_DIR: eventsDir }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      (error, _stdout, stderr) => resolve({ status: error ? Number((error as { code?: number }).code ?? 1) : 0, stderr }),
    );
  });
  // The fixture contains failing tests on purpose, so vitest exits with 1.
  expect(run.status, run.stderr).toBe(1);

  const read = await readTestEvents(eventsDir);
  expect(read.problems).toEqual([]);
  events = read.events.map(({ event }) => event);
});

afterAll(async () => {
  await rm(eventsDir, { recursive: true, force: true });
});

function eventsFor(testId: string): TestResultEvent[] {
  return events.filter((event) => "test_id" in event && event.test_id === testId);
}

function finished(testId: string): TestFinishedEvent {
  const matches = eventsFor(testId).filter((event): event is TestFinishedEvent => event.type === "test_finished");
  expect(matches, testId).toHaveLength(1);
  return matches[0];
}

describe("vitest reporter", () => {
  it("writes test_started and test_finished events for a test marked with a TEST id [TEST-084]", () => {
    expect(eventsFor("TEST-901").map((event) => event.type)).toEqual(["test_started", "test_finished"]);
    expect(finished("TEST-901")).toMatchObject({ status: "passed", name: expect.stringContaining("passes [TEST-901]") });
    expect(finished("TEST-901").duration_ms).toBeGreaterThanOrEqual(0);
    expect(finished("TEST-905")).toMatchObject({ status: "skipped" });
  });

  it("records a failed result with a short message when a marked test fails or throws [TEST-085]", () => {
    expect(finished("TEST-902")).toMatchObject({ status: "failed", message: expect.stringContaining("expected 2 to be 3") });
    expect(finished("TEST-907")).toMatchObject({ status: "failed", message: expect.stringContaining("kaboom") });
    expect(finished("TEST-904")).toMatchObject({ status: "passed", flaky: true });
  });

  it("gives each TEST id named by one test its own events with the same status and duration [TEST-086]", () => {
    expect(eventsFor("TEST-903").map((event) => event.type)).toEqual(["test_started", "test_finished"]);
    expect(eventsFor("TEST-906").map((event) => event.type)).toEqual(["test_started", "test_finished"]);
    const first = finished("TEST-903");
    const second = finished("TEST-906");
    expect(second.status).toBe(first.status);
    expect(second.duration_ms).toBe(first.duration_ms);
    expect(markedTestIds("covers [TEST-001] and [TEST-002], not TEST-003 or [AC-001]")).toEqual(["TEST-001", "TEST-002"]);
  });

  it("writes run_started and run_finished around all of a run's test events [TEST-087]", async () => {
    expect(await readdir(eventsDir)).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "run_started", framework: "vitest", sequence: 1 });
    expect(events.at(-1)).toMatchObject({ type: "run_finished" });
    expect(events.filter((event) => event.type === "run_started" || event.type === "run_finished")).toHaveLength(2);
    expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index + 1));
    expect(new Set(events.map((event) => event.run_id)).size).toBe(1);
  });

  it("writes nothing for a test without a TEST id marker [TEST-088]", () => {
    const named = events.filter((event) => "name" in event && typeof event.name === "string");
    expect(named.some((event) => "name" in event && event.name?.includes("has no TEST marker"))).toBe(false);
    const reported = new Set(events.flatMap((event) => ("test_id" in event ? [event.test_id] : [])));
    expect([...reported].sort()).toEqual(["TEST-901", "TEST-902", "TEST-903", "TEST-904", "TEST-905", "TEST-906", "TEST-907"]);
  });
});
