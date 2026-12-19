#!/usr/bin/env node
import path from "node:path";
import { replayEvents } from "../projection/replay.js";
import { createGitFacts } from "../testResults/gitFacts.js";
import { projectTestResults } from "../testResults/projectResults.js";
import { readTestEvents } from "../testResults/reader.js";
import { resolveTestEventsDir } from "../testResults/writer.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";

// Prints the current test results, projected in memory from test-events/.
// Nothing is written anywhere.
async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const eventsRoot = args["events-root"] ? path.resolve(args["events-root"]) : DEFAULT_EVENTS_ROOT;
  const testEventsDir = args["test-events-dir"] ? path.resolve(args["test-events-dir"]) : resolveTestEventsDir();
  const repoRoot = path.dirname(eventsRoot);

  const validation = await validateEvents(eventsRoot);
  if (validation.errors.length > 0) {
    throw new Error(`The product event stream is invalid; run npm run validate-events for details.`);
  }
  const state = replayEvents(validation.events);
  const read = await readTestEvents(testEventsDir);
  const results = projectTestResults({ read, state, productEvents: validation.events, repoRoot, git: createGitFacts(repoRoot) });

  if (!results.folderExists || results.runCount === 0) {
    console.log(`No test runs received yet in ${testEventsDir}.`);
    console.log("Mark tests with [TEST-nnn] in their names and add ProductTestReporter to the vitest reporters.");
    return;
  }

  const tests = [...results.tests.values()];
  const count = (predicate: (test: (typeof tests)[number]) => boolean) => tests.filter(predicate).length;
  const acceptanceCriteria = [...results.acceptanceCriteria.values()];
  const countAcceptanceCriteria = (status: string) => acceptanceCriteria.filter((rollup) => rollup.status === status).length;

  console.log(`Test results from ${results.runCount} run(s) in ${testEventsDir}`);
  console.log(
    `- tests: ${count((test) => test.lastResult?.status === "passed")} passed, ${count((test) => test.lastResult?.status === "failed")} failed, ` +
      `${count((test) => test.lastResult?.status === "incomplete")} incomplete, ${count((test) => test.lastResult === null)} never run, ${count((test) => test.stale)} stale`,
  );
  console.log(
    `- acceptance criteria: ${countAcceptanceCriteria("passing")} passing, ${countAcceptanceCriteria("failing")} failing, ` +
      `${countAcceptanceCriteria("not_verified")} not yet verified, ${countAcceptanceCriteria("no_test")} with no test linked`,
  );

  const implemented = [...state.features.values()].filter((feature) => feature.status === "implemented");
  const verified = implemented.filter((feature) => results.featureVerification.get(feature.id)?.verified);
  console.log(`- features: ${verified.length} of ${implemented.length} implemented feature(s) verified`);

  const failing = tests.filter((test) => test.lastResult?.status === "failed" || test.lastResult?.status === "incomplete");
  for (const test of failing) {
    console.log(`- ${test.lastResult?.status}: ${test.testId} since ${test.failingSince}: ${test.lastResult?.message ?? ""}`);
  }
  for (const orphan of results.orphans.values()) {
    console.log(`- orphan result: ${orphan.testId} is not in the product model`);
  }
  if (results.problems.length > 0) {
    console.log(`- ${results.problems.length} unreadable line(s) were skipped`);
  }
}

function parseArgs(argv: string[]): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) {
    const token = argv[index];
    const value = argv[index + 1];
    if (!token.startsWith("--") || value === undefined) {
      throw new Error(`Unexpected argument '${token}'. Expected --events-root or --test-events-dir with a value`);
    }
    parsed[token.slice(2)] = value;
  }
  return parsed;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
