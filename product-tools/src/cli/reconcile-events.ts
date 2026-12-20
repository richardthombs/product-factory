#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { reportFolders } from "./folders.js";
import { reconcileEvents } from "../reconciliation/reconcileEvents.js";
import { writeReconciliationArtifactsForReport } from "../reconciliation/writeReconciliationArtifacts.js";

async function main(args: ParsedArgs): Promise<number> {
  const { cwd, eventsRoot, outputRoot } = reportFolders(singleArg(args, "events-root"), singleArg(args, "output-root") ?? singleArg(args, "model-root"));
  const report = await reconcileEvents({
    baseBranch: requiredArg(args, "base"),
    eventsRoot,
    cwd,
  });

  if (report.status === "clean") {
    return 0;
  }

  const result = await writeReconciliationArtifactsForReport(report, { cwd, outputRoot });

  process.stdout.write(
    `Reconciliation failed with ${report.conflicting_event_count} conflict(s). Artifacts written to ${result.yamlPath} and ${result.markdownPath}.\n`,
  );
  return 1;
}

export const command = defineCommand({
  name: "reconcile-events",
  summary: "Check this branch's product events against the latest base branch; exits 1 and writes reports if any are stale.",
  options: [
    { name: "base", value: "BRANCH", description: "The branch to compare with, such as main or origin/main.", required: true },
    { name: "events-root", value: "FOLDER", description: "The product events folder. Defaults to the configured one." },
    { name: "output-root", value: "FOLDER", description: "Where to write the reports. Defaults to the configured branch-delta folder." },
    { name: "model-root", value: "FOLDER", description: "The same as --output-root; kept for earlier scripts." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
