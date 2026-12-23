// SPDX-License-Identifier: LGPL-3.0-or-later
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  currentPlatform,
  TEST_RESULT_SCHEMA_VERSION,
  shortenMessage,
  type TestRunPlatform,
  type RunStartedEvent,
  type TestResultEvent,
  type TestRunSource,
  type TestStatus,
} from "./events.js";
import { TEST_EVENTS_DIR_VARIABLE, workspaceAt } from "../config/workspace.js";
import { CONFIG_FILE_NAME, findRepositoryRoot } from "../util/repositoryRoot.js";

export const TEST_EVENTS_FOLDER = "test-events";
export { TEST_EVENTS_DIR_VARIABLE };

/**
 * Where test result events are written: PRODUCT_TEST_EVENTS_DIR if set, otherwise
 * the test events folder that the configuration names, at the repository root
 * found from the starting folder. Throws ConfigError if the configuration is invalid.
 */
export function resolveTestEventsDir(startDir = process.cwd(), env: NodeJS.ProcessEnv = process.env): string {
  const override = env[TEST_EVENTS_DIR_VARIABLE];
  if (override && override.trim().length > 0) {
    return path.resolve(startDir, override);
  }

  const root = findRepositoryRoot(startDir);
  if (!root) {
    throw new Error(
      `Could not find the repository root from '${startDir}': no parent folder contains ${CONFIG_FILE_NAME}, product-events or .git. Set ${TEST_EVENTS_DIR_VARIABLE} to choose where test events are written.`,
    );
  }
  return workspaceAt(root, startDir, env).testEvents;
}

export type GitContext = Pick<RunStartedEvent, "commit" | "branch" | "dirty">;

export function readGitContext(cwd: string, env: NodeJS.ProcessEnv = process.env): GitContext {
  const git = (...args: string[]) => {
    try {
      return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return undefined;
    }
  };

  const commit = git("rev-parse", "HEAD");
  const branch = git("branch", "--show-current")
    || env.GITHUB_HEAD_REF
    || env.GITHUB_REF_NAME
    || env.BUILD_SOURCEBRANCHNAME
    || null;
  const status = git("status", "--porcelain");

  return {
    commit: commit && /^[0-9a-f]{40}$/.test(commit) ? commit : null,
    branch: branch && branch.length > 0 ? branch : null,
    dirty: status !== undefined && status.length > 0,
  };
}

export function detectRunSource(env: NodeJS.ProcessEnv = process.env): TestRunSource {
  const ci = env.CI ?? env.TF_BUILD ?? env.GITHUB_ACTIONS;
  return ci !== undefined && ci !== "" && ci.toLowerCase() !== "false" && ci !== "0" ? "ci" : "local";
}

/** A sortable, unique run id such as 20261219T153807123Z-3f9a1c. */
export function createRunId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:.]/g, "");
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}

export type StartTestRunOptions = {
  /** Folder used to find the checkout root and Git details. Defaults to the current folder. */
  cwd?: string;
  /** Folder to write to. Defaults to resolveTestEventsDir(cwd). */
  eventsDir?: string;
  runId?: string;
  framework?: string;
  git?: GitContext;
  source?: TestRunSource;
  /** What the run is running on. Defaults to this process's platform. */
  platform?: TestRunPlatform;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
};

export type FinishTestOptions = {
  testId: string;
  status: TestStatus;
  durationMs: number;
  name?: string;
  message?: string;
  flaky?: boolean;
};

/**
 * Writes the events of one test run to <eventsDir>/<runId>.jsonl.
 *
 * Each event is appended as one complete line straight away, so a run that
 * stops part-way leaves every earlier line valid. Timestamps never go
 * backwards within a run.
 */
export class TestRunWriter {
  readonly runId: string;
  readonly file: string;
  private sequence = 0;
  private lastOccurredAt = 0;
  private readonly now: () => Date;

  private constructor(eventsDir: string, runId: string, now: () => Date) {
    this.runId = runId;
    this.file = path.join(eventsDir, `${runId}.jsonl`);
    this.now = now;
    mkdirSync(eventsDir, { recursive: true });
  }

  static start(options: StartTestRunOptions = {}): TestRunWriter {
    const cwd = options.cwd ?? process.cwd();
    const env = options.env ?? process.env;
    const now = options.now ?? (() => new Date());
    const eventsDir = options.eventsDir ?? resolveTestEventsDir(cwd, env);
    const writer = new TestRunWriter(eventsDir, options.runId ?? createRunId(now()), now);
    const git = options.git ?? readGitContext(cwd, env);

    writer.append({
      type: "run_started",
      commit: git.commit,
      branch: git.branch,
      dirty: git.dirty,
      source: options.source ?? detectRunSource(env),
      ...(options.framework ? { framework: options.framework } : {}),
      platform: options.platform ?? currentPlatform(),
    });
    return writer;
  }

  testStarted(testId: string, name?: string): void {
    this.append({ type: "test_started", test_id: testId, ...(name ? { name } : {}) });
  }

  testFinished(options: FinishTestOptions): void {
    this.append({
      type: "test_finished",
      test_id: options.testId,
      ...(options.name ? { name: options.name } : {}),
      status: options.status,
      duration_ms: Math.max(0, Math.round(options.durationMs)),
      ...(options.status === "failed" ? { message: shortenMessage(options.message ?? "") } : {}),
      ...(options.flaky ? { flaky: true } : {}),
    });
  }

  finish(durationMs?: number): void {
    this.append({ type: "run_finished", ...(durationMs !== undefined ? { duration_ms: Math.max(0, Math.round(durationMs)) } : {}) });
  }

  private append(body: DistributiveOmit<TestResultEvent, "schema_version" | "run_id" | "sequence" | "occurred_at">): void {
    const time = Math.max(this.now().getTime(), this.lastOccurredAt);
    this.lastOccurredAt = time;
    this.sequence += 1;
    const event = {
      schema_version: TEST_RESULT_SCHEMA_VERSION,
      run_id: this.runId,
      sequence: this.sequence,
      occurred_at: new Date(time).toISOString(),
      ...body,
    } as TestResultEvent;
    appendFileSync(this.file, `${JSON.stringify(event)}\n`, "utf8");
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type InvalidateResultsOptions = {
  /** The test-events folder to write to. */
  eventsDir: string;
  testIds: string[];
  /** The product event that reworded the scenarios or their acceptance criterion. */
  productEventId: string;
  now?: () => Date;
};

/**
 * Writes one results_invalidated event, in a file of its own, so that earlier
 * results of the scenarios stop counting until each has a new result. Writes
 * nothing, and returns null, when there are no scenarios. Returns the file.
 */
export function writeResultsInvalidated(options: InvalidateResultsOptions): string | null {
  const testIds = [...new Set(options.testIds)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (testIds.length === 0) {
    return null;
  }
  const now = (options.now ?? (() => new Date()))();
  const runId = createRunId(now);
  const event: TestResultEvent = {
    schema_version: TEST_RESULT_SCHEMA_VERSION,
    run_id: runId,
    sequence: 1,
    occurred_at: now.toISOString(),
    type: "results_invalidated",
    test_ids: testIds,
    product_event_id: options.productEventId,
  };
  mkdirSync(options.eventsDir, { recursive: true });
  const file = path.join(options.eventsDir, `${runId}.jsonl`);
  appendFileSync(file, `${JSON.stringify(event)}\n`, "utf8");
  return file;
}
