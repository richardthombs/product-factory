#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { defineCommand, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { resolveWorkspace } from "../config/workspace.js";
import { check, CHECK_FAILURES, CHECK_NAMES } from "../commands/check.js";
import { writeReconciliationArtifactsForReport } from "../reconciliation/writeReconciliationArtifacts.js";

async function main(args: ParsedArgs): Promise<number> {
  const workspace = resolveWorkspace();
  const eventsArg = singleArg(args, "events-root");
  const modelArg = singleArg(args, "model-root");
  const baseBranch = requiredArg(args, "base");
  const result = await check({
    root: workspace.root,
    eventsRoot: eventsArg ? path.resolve(eventsArg) : workspace.productEvents,
    modelRoot: modelArg ? path.resolve(modelArg) : workspace.productModel,
    baseBranch,
    todos: { root: workspace.root, todoEventsRoot: workspace.todoEvents, todoListFile: workspace.todoList },
  });

  if (result.status === "nothing_to_check") {
    console.log("There are no product events to check yet, so there is nothing to check.");
    return 0;
  }
  for (const name of result.passed) {
    console.log(`Passed: ${CHECK_NAMES[name]}.`);
  }
  if (result.status === "passed") {
    const todoCount = result.todoEventCount > 0 ? `, ${result.todoEventCount} todo events` : "";
    console.log(`All checks passed against ${baseBranch} (${result.eventCount} product events${todoCount}).`);
    return 0;
  }

  const advice = {
    events: "Fix the product events listed, using the product-factory commands rather than editing them by hand.",
    model: "Run product-factory rebuild and commit the product model it writes.",
    todoEvents: "Fix the todo events listed, using the todo commands rather than editing them by hand.",
    todoList: "Run product-factory rebuild and commit the todo list it writes.",
    reconcile: `Bring ${baseBranch} into this branch and record the change again against its latest state.`,
  }[result.failed];
  console.error(`Check failed: ${CHECK_FAILURES[result.failed]}.`);
  for (const detail of result.details) {
    console.error(`- ${detail}`);
  }
  if (result.reconciliation) {
    const written = await writeReconciliationArtifactsForReport(result.reconciliation, { cwd: workspace.root, outputRoot: workspace.branchDelta });
    console.error(`The reconciliation report is in ${written.markdownPath}.`);
  }
  console.error(advice);
  return 1;
}

export const command = defineCommand({
  name: "check",
  summary:
    "Check that the product events are valid, the committed product model is up to date, the todo events and committed todo list are too, and the product events reconcile with a base branch. Changes nothing. The pre-push hook runs it.",
  options: [
    { name: "base", value: "BRANCH", description: "The branch to reconcile against, such as origin/main.", required: true },
    { name: "events-root", value: "FOLDER", description: "The product events folder. Defaults to the configured one." },
    { name: "model-root", value: "FOLDER", description: "The product model folder. Defaults to the configured one." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
