#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Records one test run's outcomes, given as a JSON document, into the
// test-events folder — the supported way for a runner outside vitest, such as
// node:test, to feed its marked scenarios' results into the projections.
import { readFileSync } from "node:fs";
import path from "node:path";
import { defineCommand, runIfMain, UsageError, type ParsedArgs, singleArg } from "./args.js";
import { TEST_ID_PATTERN } from "../testResults/recording.js";
import type { TestStatus } from "../testResults/events.js";
import { TestRunWriter } from "../testResults/writer.js";

const STATUSES: readonly string[] = ["passed", "failed", "skipped"];

type RecordedResult = {
  testId: string;
  status: TestStatus;
  durationMs: number;
  name?: string;
  message?: string;
  flaky?: boolean;
};

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Parses and checks one outcomes document. Every problem found is named, so a
 * runner's author can fix the whole document at once.
 */
export function parseOutcomesDocument(text: string): { framework: string | undefined; results: RecordedResult[] } {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch (error) {
    throw new UsageError(`The outcomes document is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    throw new UsageError("The outcomes document must be a JSON object with a 'results' array.");
  }
  const { framework, results: rawResults } = document as { framework?: unknown; results?: unknown };
  if (framework !== undefined && (typeof framework !== "string" || framework.trim().length === 0)) {
    throw new UsageError("'framework' must be a non-empty string naming the test framework, such as \"node:test\".");
  }
  if (!Array.isArray(rawResults)) {
    throw new UsageError("The outcomes document must have a 'results' array.");
  }

  const problems: string[] = [];
  const results: RecordedResult[] = rawResults.map((raw, index) => {
    const where = `results[${index}]`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      problems.push(`${where} must be an object with a 'testId' and a 'status'.`);
      return { testId: "", status: "passed", durationMs: 0 };
    }
    const { testId, status, durationMs, name, message, flaky } = raw as Record<string, unknown>;
    if (typeof testId !== "string" || !TEST_ID_PATTERN.test(testId)) {
      problems.push(`${where}.testId must be a TEST id such as "TEST-001", but was ${JSON.stringify(testId)}.`);
    }
    if (typeof status !== "string" || !STATUSES.includes(status)) {
      problems.push(`${where}.status must be one of ${STATUSES.map((candidate) => `"${candidate}"`).join(", ")}, but was ${JSON.stringify(status)}.`);
    }
    if (durationMs !== undefined && (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0)) {
      problems.push(`${where}.durationMs must be a number of milliseconds of 0 or more, but was ${JSON.stringify(durationMs)}.`);
    }
    for (const [field, value] of [["name", name], ["message", message]] as const) {
      if (value !== undefined && typeof value !== "string") {
        problems.push(`${where}.${field} must be a string, but was ${JSON.stringify(value)}.`);
      }
    }
    if (flaky !== undefined && typeof flaky !== "boolean") {
      problems.push(`${where}.flaky must be true or false, but was ${JSON.stringify(flaky)}.`);
    }
    return {
      testId: testId as string,
      status: status as TestStatus,
      durationMs: (durationMs as number | undefined) ?? 0,
      ...(typeof name === "string" ? { name } : {}),
      ...(typeof message === "string" ? { message } : {}),
      ...(typeof flaky === "boolean" ? { flaky } : {}),
    };
  });
  if (problems.length > 0) {
    throw new UsageError(`The outcomes document is not valid:\n- ${problems.join("\n- ")}`);
  }
  return { framework: framework as string | undefined, results };
}

async function main(args: ParsedArgs): Promise<void> {
  const file = singleArg(args, "file");
  const text = file !== undefined ? readFileSync(path.resolve(process.cwd(), file), "utf8") : await readStdin();
  const { framework, results } = parseOutcomesDocument(text);

  // Records what it is given without consulting the product model: matching
  // results to scenarios happens when the projection reads the events.
  const writer = TestRunWriter.start({ framework });
  for (const result of results) {
    writer.testStarted(result.testId, result.name);
    writer.testFinished({
      testId: result.testId,
      status: result.status,
      durationMs: result.durationMs,
      ...(result.name !== undefined ? { name: result.name } : {}),
      ...(result.message !== undefined ? { message: result.message } : {}),
      ...(result.flaky !== undefined ? { flaky: result.flaky } : {}),
    });
  }
  writer.finish();
  console.log(`Recorded ${results.length} result(s)${framework ? ` from ${framework}` : ""} in ${writer.file}`);
}

export const command = defineCommand({
  name: "record-test-run",
  summary: "Record one test run's outcomes from a JSON document into the test events folder.",
  details: [
    "Records the outcomes of a test run from any framework, in the same event format the vitest reporter writes,",
    "to the test-events folder. Read the document from standard input, or from a file with --file.",
    "",
    'The document is one JSON object: {"framework":"node:test","results":[...]}',
    "'framework' is optional and any non-empty string naming the framework that ran. Each entry of 'results':",
    "  testId      required, a TEST id such as \"TEST-001\"",
    "  status      required, one of passed, failed, skipped",
    "  durationMs  optional, milliseconds, defaults to 0",
    "  name        optional, the test's name",
    "  message     optional, the failure message of a failed result",
    "  flaky       optional, true when the test passed only after a retry",
    "",
    "It never consults the product model: results are matched to scenarios when the projection reads them.",
  ].join("\n"),
  options: [
    { name: "file", value: "FILE", description: "A JSON file of outcomes to read. Reads standard input when left out." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);