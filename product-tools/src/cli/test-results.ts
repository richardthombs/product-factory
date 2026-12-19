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
    platforms: config.testResults.platforms,
  });

  if (!results.folderExists || results.runCount === 0) {
    console.log(`No test runs received yet in ${testEventsDir}.`);
    console.log("Mark tests with [TEST-nnn] in their names and add ProductTestReporter to the vitest reporters.");
    return;
  }

  const imported = [...read.runs.values()].filter((run) => run.importedFrom !== null).length;
  console.log(`Test results from ${results.runCount} run(s) in ${testEventsDir}${imported > 0 ? `, ${imported} of them imported` : ""}`);
  if (results.declaredPlatforms.length > 0) {
    console.log(`- declared platforms: ${results.declaredPlatforms.join(", ")}`);
  } else {
    console.log(`- platforms with results: ${results.recordedPlatforms.join(", ")}`);
  }
  if (results.ignoredRunCount > 0) {
    console.log(`- ignored ${results.ignoredRunCount} run(s) from platforms that are not declared`);
  }

  const product = results.testStatuses.get(state.product.id);
  const coverage = product?.coverage ?? "no_tests";
  console.log(`- coverage: ${coverage === "covered" ? "every acceptance criterion has tests" : formatStatus(coverage)}`);

  // Each platform is reported on its own; results are never combined across platforms.
  const implemented = [...state.features.values()].filter((feature) => feature.status === "implemented");
  for (const entry of product?.platforms ?? []) {
    const key = entry.platform;
    const name = key ?? "no platform (never run anywhere)";
    const onPlatform = (id: string) => results.testStatuses.get(id)?.platforms.find((platform) => platform.platform === key);
    const tests = [...results.tests.values()].flatMap((entries) => entries.filter((result) => result.platform === key));
    const count = (predicate: (test: (typeof tests)[number]) => boolean) => tests.filter(predicate).length;
    const labels = (["stale", "flaky", "skipped", "running"] as const).filter((label) => entry[label]);
    const counts = results.testStatusCounts.get(state.product.id)?.find((platform) => platform.platform === key)?.counts;

    console.log(`${name}:`);
    console.log(`- product test status: ${formatStatus(entry.status)}${labels.length > 0 ? ` (${labels.join(", ")})` : ""}`);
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

    // Features recorded as implemented, by test status on this platform. Other recorded statuses are left out.
    const statusOf = (id: string) => onPlatform(id)?.status ?? results.testStatuses.get(id)?.coverage ?? "no_tests";
    const byStatus = (status: string) => implemented.filter((feature) => statusOf(feature.id) === status).length;
    console.log(
      `- implemented features: ${byStatus("passed")} passed, ${byStatus("failed")} failed, ${byStatus("incomplete")} incomplete, ` +
        `${byStatus("never_run")} never run, ${byStatus("partial_coverage")} with partial coverage, ${byStatus("no_tests")} with no tests, ` +
        `${implemented.filter((feature) => onPlatform(feature.id)?.stale).length} stale`,
    );
    for (const feature of implemented.filter((candidate) => statusOf(candidate.id) !== "passed")) {
      console.log(`- implemented but ${formatStatus(statusOf(feature.id)).toLowerCase()}: ${feature.id}`);
    }
    for (const test of tests.filter((candidate) => candidate.lastResult?.status === "failed" || candidate.lastResult?.status === "incomplete")) {
      console.log(`- ${test.lastResult?.status}: ${test.testId} since ${test.failingSince}: ${test.lastResult?.message ?? ""}`);
    }
  }

  for (const testId of results.orphans.keys()) {
    console.log(`- orphan result: ${testId} is not in the product model`);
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
