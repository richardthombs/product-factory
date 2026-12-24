#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs } from "./args.js";
import { commandFolders } from "./folders.js";
import { rebuildModel } from "../commands/rebuildModel.js";
import { resolveWorkspace } from "../config/workspace.js";
import { rebuildTodoList } from "../todos/todoCommands.js";

async function main(args: ParsedArgs): Promise<void> {
  const [eventsArg, modelArg] = args._;
  const { eventsRoot, modelRoot } = commandFolders(eventsArg, modelArg);
  const summary = await rebuildModel(eventsRoot, modelRoot);

  console.log("Rebuild completed successfully.");
  console.log(`- events: ${summary.eventCount}`);
  console.log(`- capabilities: ${summary.capabilityCount}`);
  console.log(`- features: ${summary.featureCount}`);
  console.log(`- requirements: ${summary.requirementCount}`);
  console.log(`- acceptance criteria: ${summary.acceptanceCriterionCount}`);

  // The todo list is regenerated with the product model, from its own events.
  const workspace = resolveWorkspace();
  const todos = await rebuildTodoList({ root: workspace.root, todoEventsRoot: workspace.todoEvents, todoListFile: workspace.todoList });
  if (todos.written) {
    console.log(`- todos: ${todos.todoCount}`);
  }
}

export const command = defineCommand({
  name: "rebuild",
  summary: "Validate the product events and regenerate the product model, and the todo list from the todo events.",
  options: [],
  positionals: [
    { name: "events-folder", description: "The product events folder. Defaults to the configured one." },
    { name: "model-folder", description: "The product model folder. Defaults to the configured one." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
