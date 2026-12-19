#!/usr/bin/env node
import path from "node:path";
import { loadConfig } from "../config/config.js";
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
  const config = await loadConfig(repoRoot);
  const read = await readTestEvents(testEventsDir);
  const results = projectTestResults({
    read,
    state,
    productEvents: validation.events,
    repoRoot,
    git: createGitFacts(repoRoot),
    expectedPlatforms: config.testResults.platforms,
  });
  const multiplePlatforms = results.platforms.length > 1;

  if (!results.folderExists || results.runCount === 0) {
    console.log(`No test runs received yet in ${testEventsDir}.`);
    console.log("Mark tests with [TEST-nnn] in their names and add ProductTestReporter to the vitest reporters.");
    return;
  }

  const tests = [...results.tests.values()];
  const count = (predicate: (test: (typeof tests)[number]) => boolean) => tests.filter(predicate).length;
  const product = results.testStatuses.get(state.product.id);
  const counts = results.testStatusCounts.get(state.product.id);
  const labels = product ? ["stale", "flaky", "skipped", "running"].filter((label) => product[label as "stale"]) : [];

  const imported = [...read.runs.values()].filter((run) => run.importedFrom !== null).length;
  console.log(`Test results from ${results.runCount} run(s) in ${testEventsDir}${imported > 0 ? `, ${imported} of them imported` : ""}`);
  if (results.platforms.length > 0) {
    console.log(`- platforms with results: ${results.platforms.join(", ")}`);
  }
  if (results.expectedPlatforms.length > 0) {
    console.log(`- expected platforms: ${results.expectedPlatforms.join(", ")}`);
    for (const platform of results.expectedPlatforms) {
      const missing = tests.filter((test) => results.testStatuses.get(test.testId)?.notRunOn.includes(platform)).length;
      if (missing > 0) {
        console.log(`- not run on ${platform}: ${missing} test(s) with results from other platforms`);
      }
    }
  }
  console.log(`- product test status: ${formatStatus(product?.status ?? "no_tests")}${labels.length > 0 ? ` (${labels.join(", ")})` : ""}`);
  console.log(
    `- tests: ${count((test) => test.lastResult?.status === "passed")} passed, ${count((test) => test.lastResult?.status === "failed")} failed, ` +
      `${count((test) => test.lastResult?.status === "incomplete")} incomplete, ${count((test) => test.lastResult === null)} never run, ${count((test) => test.stale)} stale`,
  );
  if (counts) {
    console.log(
      `- acceptance criteria: ${counts.passed} passed, ${counts.failed} failed, ${counts.incomplete} incomplete, ` +
        `${counts.never_run} never run, ${counts.no_tests} with no tests`,
    );
  }

  // Features recorded as implemented, by test status. Other recorded statuses are left out.
  const implemented = [...state.features.values()]
    .filter((feature) => feature.status === "implemented")
    .map((feature) => ({ id: feature.id, testStatus: results.testStatuses.get(feature.id) }));
  const byStatus = (status: string) => implemented.filter((feature) => feature.testStatus?.status === status).length;
  console.log(
    `- implemented features: ${byStatus("passed")} passed, ${byStatus("failed")} failed, ${byStatus("incomplete")} incomplete, ` +
      `${byStatus("never_run")} never run, ${byStatus("partial_coverage")} with partial coverage, ${byStatus("no_tests")} with no tests, ` +
      `${implemented.filter((feature) => feature.testStatus?.stale).length} stale`,
  );
  for (const feature of implemented.filter((candidate) => candidate.testStatus?.status !== "passed")) {
    console.log(`- implemented but ${formatStatus(feature.testStatus?.status ?? "no_tests").toLowerCase()}: ${feature.id}`);
  }

  const failing = tests.filter((test) => test.lastResult?.status === "failed" || test.lastResult?.status === "incomplete");
  for (const test of failing) {
    const where = multiplePlatforms && test.lastResult?.platform ? ` on ${test.lastResult.platform}` : "";
    console.log(`- ${test.lastResult?.status}${where}: ${test.testId} since ${test.failingSince}: ${test.lastResult?.message ?? ""}`);
    if (multiplePlatforms) {
      for (const platform of test.platforms) {
        console.log(`    ${platform.platform}: ${platform.lastResult?.status ?? (platform.skippedSince ? "skipped" : "never run")}`);
      }
    }
  }
  for (const orphan of results.orphans.values()) {
    console.log(`- orphan result: ${orphan.testId} is not in the product model`);
  }
  if (results.problems.length > 0) {
    console.log(`- ${results.problems.length} unreadable line(s) were skipped`);
  }
}

/** "never_run" becomes "Never run". */
function formatStatus(status: string): string {
  const words = status.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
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
