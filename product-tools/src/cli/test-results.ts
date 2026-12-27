#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs, singleArg } from "./args.js";
import path from "node:path";
import { resolveWorkspace, workspaceAt } from "../config/workspace.js";
import { replayEvents } from "../projection/replay.js";
import { deprecationOf } from "../domain/deprecation.js";
import { createGitFacts } from "../testResults/gitFacts.js";
import { hasAnyOutcome, latestOutcome, projectTestResults } from "../testResults/projectResults.js";
import { readTestEvents } from "../testResults/reader.js";
import { repositoryRootForEvents } from "../util/repositoryRoot.js";
import { validateEvents } from "../validation/validateEvents.js";

// Prints the current test results, projected in memory from test-events/.
// Nothing is written anywhere.
async function main(args: ParsedArgs): Promise<void> {
  const eventsArg = singleArg(args, "events-root");
  const testEventsArg = singleArg(args, "test-events-dir");
  // With --events-root, the repository is the one holding those events.
  const workspace = eventsArg ? workspaceAt(repositoryRootForEvents(path.resolve(eventsArg))) : resolveWorkspace();
  const eventsRoot = eventsArg ? path.resolve(eventsArg) : workspace.productEvents;
  const testEventsDir = testEventsArg ? path.resolve(testEventsArg) : workspace.testEvents;
  const repoRoot = workspace.root;

  const validation = await validateEvents(eventsRoot);
  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`The product event stream is invalid:\n${details}`);
  }
  const state = replayEvents(validation.events);
  const config = workspace.config;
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
  for (const run of results.runs) {
    console.log(`- run ${run.runId}: framework ${run.framework ?? "(not recorded)"}`);
  }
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
  if (product?.neverRun) {
    console.log("- no test has a result on any platform yet");
  }

  // Each platform is reported on its own; results are never combined across platforms.
  const implemented = [...state.features.values()].filter((feature) => feature.status === "implemented");
  // Deprecated scenarios, directly or through the criterion or requirement above them, count towards nothing.
  const deprecated = new Map([...state.tests.keys()].flatMap((testId) => {
    const deprecation = deprecationOf(state, "test", testId);
    return deprecation ? [[testId, deprecation] as const] : [];
  }));
  const liveResults = [...results.tests].filter(([testId]) => !deprecated.has(testId));
  for (const entry of product?.platforms ?? []) {
    const onPlatform = (id: string) => results.testStatuses.get(id)?.platforms.find((platform) => platform.platform === entry.platform);
    const stale = liveResults.map(([, entries]) => entries).filter((entries) => entries.some((result) => result.platform === entry.platform && result.stale)).length;

    console.log(`${entry.platform}:`);
    console.log(
      `- tests: ${entry.passed} of ${entry.total} passed; ${entry.failed} failed, ${entry.incomplete} incomplete, ` +
        `${entry.skipped} skipped, ${entry.neverRun} never run${entry.needsRerun > 0 ? `, ${entry.needsRerun} needing a re-run` : ""}` +
        `${entry.notApplicable > 0 ? `; ${entry.notApplicable} not applicable` : ""}` +
        `${stale > 0 ? `; ${stale} with stale results` : ""}`,
    );

    // Features recorded as implemented, by how many of their tests passed on this platform. Other recorded statuses are left out.
    const statusOfFeature = (id: string) => onPlatform(id)?.status ?? results.testStatuses.get(id)?.coverage ?? "no_tests";
    const byStatus = (status: string) => implemented.filter((feature) => statusOfFeature(feature.id) === status).length;
    console.log(
      `- implemented features: ${byStatus("all_passed")} all passed, ${byStatus("some_passed")} some passed, ${byStatus("none_passed")} none passed, ` +
        `${byStatus("no_tests")} with no tests`,
    );
    // A feature whose tests all do not apply to this platform has nothing to pass here.
    for (const feature of implemented.filter((candidate) => !["all_passed", "not_applicable"].includes(statusOfFeature(candidate.id)))) {
      const counts = onPlatform(feature.id);
      console.log(`- implemented but not all passed: ${feature.id}${counts ? ` (${counts.passed} of ${counts.total})` : " (no tests)"}`);
    }
    for (const [testId, entries] of liveResults) {
      const result = entries.find((candidate) => candidate.platform === entry.platform);
      if (result && latestOutcome(result) === "needs_rerun") {
        console.log(`- needs re-run: ${testId}, reworded by ${result.invalidated!.productEventId} after its last result`);
      } else if (result?.lastResult && (result.lastResult.status === "failed" || result.lastResult.status === "incomplete") && result.skippedSince === null) {
        console.log(`- ${result.lastResult.status}: ${testId} since ${result.failingSince}: ${result.lastResult.message ?? ""}`);
      }
    }
  }

  for (const testId of results.orphans.keys()) {
    console.log(`- orphan result: ${testId} is not in the product model`);
  }
  for (const [testId, deprecation] of deprecated) {
    if ((results.tests.get(testId) ?? []).some(hasAnyOutcome)) {
      const through = deprecation.id === testId ? "" : ` through ${deprecation.id}`;
      console.log(`- result for a deprecated scenario: ${testId} is deprecated${through} (${deprecation.reason}); its test code can be removed`);
    }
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

export const command = defineCommand({
  name: "test-results",
  summary: "Print the current test results for each platform. Writes nothing.",
  options: [
    { name: "events-root", value: "FOLDER", description: "The product events folder. Defaults to the configured one." },
    { name: "test-events-dir", value: "FOLDER", description: "The test events folder. Defaults to PRODUCT_TEST_EVENTS_DIR or the configured one." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
