import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateTestResultEvent } from "../src/testResults/events.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { TestRunWriter, resolveTestEventsDir } from "../src/testResults/writer.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(directory);
  return directory;
}

const git = { commit: "0123456789abcdef0123456789abcdef01234567", branch: "main", dirty: false };
const envelope = { schema_version: 1, run_id: "run-1", sequence: 1, occurred_at: "2026-06-01T09:00:00.000Z" };
const runStarted = { ...envelope, type: "run_started", commit: git.commit, branch: "main", dirty: false, source: "local" };
const testFinished = { ...envelope, type: "test_finished", test_id: "TEST-001", status: "passed", duration_ms: 12 };

function without<T extends object>(value: T, key: keyof T): Partial<T> {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

async function readJsonLines(file: string): Promise<Array<Record<string, unknown>>> {
  return (await readFile(file, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
}

describe("test result event format", () => {
  it("requires every event to carry a schema version, type, run id, sequence number and UTC timestamp [TEST-076]", () => {
    expect(validateTestResultEvent(runStarted)).toEqual([]);
    expect(validateTestResultEvent({ ...envelope, type: "run_finished" })).toEqual([]);

    for (const key of ["schema_version", "type", "run_id", "sequence", "occurred_at"] as const) {
      expect(validateTestResultEvent(without({ ...envelope, type: "run_finished" }, key)), key).not.toEqual([]);
    }
    expect(validateTestResultEvent({ ...envelope, type: "run_finished", schema_version: 2 })).not.toEqual([]);
    expect(validateTestResultEvent({ ...envelope, type: "run_finished", sequence: 0 })).not.toEqual([]);
    expect(validateTestResultEvent({ ...envelope, type: "run_finished", occurred_at: "2026-06-01T10:00:00+01:00" })).not.toEqual([]);
    expect(validateTestResultEvent({ ...envelope, type: "something_else" })).not.toEqual([]);
  });

  it("requires run_started to record the commit, branch, uncommitted-changes flag and run source [TEST-077]", () => {
    for (const key of ["commit", "branch", "dirty", "source"] as const) {
      expect(validateTestResultEvent(without(runStarted, key)), key).not.toEqual([]);
    }
    // Outside Git, or on a detached HEAD, commit and branch are recorded as null rather than left out.
    expect(validateTestResultEvent({ ...runStarted, commit: null, branch: null })).toEqual([]);
    expect(validateTestResultEvent({ ...runStarted, commit: "not-a-sha" })).not.toEqual([]);
    expect(validateTestResultEvent({ ...runStarted, source: "laptop" })).not.toEqual([]);
  });

  it("requires test_finished to record the TEST id, status and duration, and a message when the test failed [TEST-078]", () => {
    expect(validateTestResultEvent(testFinished)).toEqual([]);
    for (const key of ["test_id", "status", "duration_ms"] as const) {
      expect(validateTestResultEvent(without(testFinished, key)), key).not.toEqual([]);
    }
    expect(validateTestResultEvent({ ...testFinished, status: "broken" })).not.toEqual([]);
    expect(validateTestResultEvent({ ...testFinished, test_id: "AC-001" })).not.toEqual([]);
    expect(validateTestResultEvent({ ...testFinished, status: "failed" })).not.toEqual([]);
    expect(validateTestResultEvent({ ...testFinished, status: "failed", message: "expected 1 to be 2" })).toEqual([]);
    expect(validateTestResultEvent({ ...testFinished, status: "skipped" })).toEqual([]);
  });
});

describe("test result storage", () => {
  it("writes each of two simultaneous runs only to its own file [TEST-079]", async () => {
    const eventsDir = await tempDir("test-events-parallel-");
    const first = TestRunWriter.start({ eventsDir, git, source: "local" });
    const second = TestRunWriter.start({ eventsDir, git, source: "local" });

    // Interleave the two runs as parallel processes would.
    first.testStarted("TEST-001");
    second.testStarted("TEST-002");
    second.testFinished({ testId: "TEST-002", status: "passed", durationMs: 3 });
    first.testFinished({ testId: "TEST-001", status: "failed", durationMs: 5, message: "boom" });
    first.finish();
    second.finish();

    expect(first.runId).not.toBe(second.runId);
    expect((await readdir(eventsDir)).sort()).toEqual([`${first.runId}.jsonl`, `${second.runId}.jsonl`].sort());
    for (const writer of [first, second]) {
      const events = await readJsonLines(writer.file);
      expect(events.map((event) => event.run_id)).toEqual(events.map(() => writer.runId));
      expect(events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
      expect(events.map((event) => event.type)).toEqual(["run_started", "test_started", "test_finished", "run_finished"]);
      expect(events.every((event) => validateTestResultEvent(event).length === 0)).toBe(true);
    }
  });

  it("keeps every line written before a run stopped part-way readable [TEST-080]", async () => {
    const eventsDir = await tempDir("test-events-crash-");
    const writer = TestRunWriter.start({ eventsDir, git, source: "local" });
    writer.testStarted("TEST-001");
    writer.testFinished({ testId: "TEST-001", status: "passed", durationMs: 1 });
    writer.testStarted("TEST-002");
    // The process stops while writing the next line.
    appendFileSync(writer.file, '{"schema_version":1,"type":"test_fin', "utf8");

    const read = await readTestEvents(eventsDir);
    expect(read.events.map(({ event }) => event.type)).toEqual(["run_started", "test_started", "test_finished", "test_started"]);
    expect(read.problems).toEqual([expect.objectContaining({ line: 5, message: expect.stringMatching(/Incomplete last line/) })]);
  });

  it("finds the checkout root from a subfolder, unless PRODUCT_TEST_EVENTS_DIR chooses another folder [TEST-081]", async () => {
    const gitCheckout = await tempDir("test-events-root-git-");
    mkdirSync(path.join(gitCheckout, ".git"));
    mkdirSync(path.join(gitCheckout, "src", "App", "bin", "Debug"), { recursive: true });

    const productCheckout = await tempDir("test-events-root-product-");
    mkdirSync(path.join(productCheckout, "product-events"));
    mkdirSync(path.join(productCheckout, "crates", "engine"), { recursive: true });

    expect(resolveTestEventsDir(path.join(gitCheckout, "src", "App", "bin", "Debug"), {})).toBe(path.join(gitCheckout, "test-events"));
    expect(resolveTestEventsDir(path.join(productCheckout, "crates", "engine"), {})).toBe(path.join(productCheckout, "test-events"));

    const override = path.join(await tempDir("test-events-override-"), "results");
    expect(resolveTestEventsDir(path.join(gitCheckout, "src"), { PRODUCT_TEST_EVENTS_DIR: override })).toBe(override);

    const writer = TestRunWriter.start({ cwd: path.join(gitCheckout, "src", "App", "bin", "Debug"), env: {}, git, source: "local" });
    writer.finish();
    expect(path.dirname(writer.file)).toBe(path.join(gitCheckout, "test-events"));
  });

  it("is ignored by git in a fresh clone and adds nothing to product history [TEST-082]", async () => {
    // A fresh checkout: a new repository containing this project's .gitignore and an empty product history.
    const clone = await tempDir("test-events-clone-");
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: clone, stdio: "ignore" });
    git("init", "--quiet", "--initial-branch=main");
    writeFileSync(path.join(clone, ".gitignore"), await readFile(path.join(repoRoot, ".gitignore"), "utf8"));
    for (const folder of ["product-events", "product-model"]) {
      mkdirSync(path.join(clone, folder));
      writeFileSync(path.join(clone, folder, ".gitkeep"), "");
    }
    git("add", ".");
    git("commit", "--quiet", "-m", "fresh checkout");

    const writer = TestRunWriter.start({ cwd: clone, env: {}, source: "local" });
    writer.testStarted("TEST-001");
    writer.testFinished({ testId: "TEST-001", status: "passed", durationMs: 1 });
    writer.finish();

    expect(path.dirname(writer.file)).toBe(path.join(clone, "test-events"));
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: clone, encoding: "utf8" });
    expect(status).toBe("");
  });

  it("orders events by time, then run id, then numeric sequence, whatever the files are called [TEST-083]", async () => {
    const eventsDir = await tempDir("test-events-order-");
    const at = "2026-06-01T09:00:00.000Z";
    const line = (runId: string, sequence: number, occurredAt = at) =>
      JSON.stringify({ schema_version: 1, type: "test_started", run_id: runId, sequence, occurred_at: occurredAt, test_id: "TEST-001" });

    // File names sort in the opposite order to the run ids inside them.
    writeFileSync(path.join(eventsDir, "a.jsonl"), [line("run-b", 10), line("run-b", 9), line("run-b", 1, "2026-06-01T08:59:59Z")].join("\n") + "\n");
    writeFileSync(path.join(eventsDir, "b.jsonl"), [line("run-a", 2), line("run-a", 1)].join("\n") + "\n");

    const read = await readTestEvents(eventsDir);
    expect(read.problems).toEqual([]);
    expect(read.events.map(({ event }) => `${event.run_id}#${event.sequence}`)).toEqual([
      "run-b#1",
      "run-a#1",
      "run-a#2",
      "run-b#9",
      "run-b#10",
    ]);
  });
});
