// SPDX-License-Identifier: LGPL-3.0-or-later
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { ErrorObject } from "ajv";

// Test result events are written by test runs, one JSON object per line, to
// test-events/<run_id>.jsonl. They are local, git-ignored and never part of
// product history. The JSON Schema in product-tools/schemas is the contract
// for emitters in any language; the types here mirror it.

export const TEST_RESULT_SCHEMA_VERSION = 1 as const;

// Built with path rather than new URL(..., import.meta.url), which bundlers rewrite into asset URLs.
export const TEST_RESULT_SCHEMA_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "schemas", "test-result-event.v1.schema.json");

export type TestRunSource = "local" | "ci";
export type TestStatus = "passed" | "failed" | "skipped";

type Envelope = {
  schema_version: typeof TEST_RESULT_SCHEMA_VERSION;
  run_id: string;
  sequence: number;
  occurred_at: string;
};

/** What a test run ran on. os is linux, windows or macos, or another name for other systems. */
export type TestRunPlatform = {
  os: string;
  arch: string;
  runtime: string;
  runtime_version: string;
};

export type RunStartedEvent = Envelope & {
  type: "run_started";
  commit: string | null;
  branch: string | null;
  dirty: boolean;
  source: TestRunSource;
  framework?: string;
  /** Missing from runs recorded before platforms were. */
  platform?: TestRunPlatform;
};

/** Operating system names used in test results, from Node's names for them. */
export function operatingSystemName(nodePlatform: NodeJS.Platform | string): string {
  switch (nodePlatform) {
    case "win32":
      return "windows";
    case "darwin":
      return "macos";
    default:
      return nodePlatform;
  }
}

/** The platform this process is running on. */
export function currentPlatform(
  nodePlatform: NodeJS.Platform | string = process.platform,
  arch: string = process.arch,
  nodeVersion: string = process.versions.node,
): TestRunPlatform {
  return { os: operatingSystemName(nodePlatform), arch, runtime: "node", runtime_version: nodeVersion };
}

export type TestStartedEvent = Envelope & {
  type: "test_started";
  test_id: string;
  name?: string;
};

export type TestFinishedEvent = Envelope & {
  type: "test_finished";
  test_id: string;
  name?: string;
  status: TestStatus;
  duration_ms: number;
  message?: string;
  flaky?: boolean;
};

export type RunFinishedEvent = Envelope & {
  type: "run_finished";
  duration_ms?: number;
};

/**
 * Written, in a file of its own, when a product change rewords what test
 * scenarios prove: their earlier results stop counting, on every platform,
 * until each scenario has a new result there. Not part of any test run.
 */
export type ResultsInvalidatedEvent = Envelope & {
  type: "results_invalidated";
  test_ids: string[];
  /** The product event that reworded the scenarios or their acceptance criterion. */
  product_event_id: string;
};

export type TestResultEvent = RunStartedEvent | TestStartedEvent | TestFinishedEvent | RunFinishedEvent | ResultsInvalidatedEvent;

/** Longest failure message an emitter writes; longer messages are cut short. */
export const MAX_MESSAGE_LENGTH = 2000;

let validator: ReturnType<Ajv2020["compile"]> | undefined;

function schemaValidator() {
  if (!validator) {
    const schema = JSON.parse(readFileSync(TEST_RESULT_SCHEMA_PATH, "utf8"));
    validator = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
  }
  return validator;
}

/** Checks a parsed line against the JSON Schema. Returns the problems found, or an empty list. */
export function validateTestResultEvent(value: unknown): string[] {
  const validate = schemaValidator();
  if (validate(value)) {
    return [];
  }
  return (validate.errors ?? [])
    .filter((error: ErrorObject) => error.keyword !== "if")
    .map((error: ErrorObject) => `${error.instancePath || "/"} ${error.message ?? "is invalid"}`.trim());
}

export function isTestResultEvent(value: unknown): value is TestResultEvent {
  return validateTestResultEvent(value).length === 0;
}

/**
 * Order of test result events: occurred_at as a point in time, then run id,
 * then sequence number compared as a number.
 */
export function compareTestResultEvents(a: TestResultEvent, b: TestResultEvent): number {
  const byTime = Math.sign(Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  if (byTime !== 0) {
    return byTime;
  }
  if (a.run_id !== b.run_id) {
    return a.run_id < b.run_id ? -1 : 1;
  }
  return Math.sign(a.sequence - b.sequence);
}

export function shortenMessage(message: string): string {
  const singleSpaced = message.replace(/\s+/g, " ").trim();
  const text = singleSpaced.length > 0 ? singleSpaced : "Test failed";
  return text.length <= MAX_MESSAGE_LENGTH ? text : `${text.slice(0, MAX_MESSAGE_LENGTH - 1)}…`;
}
