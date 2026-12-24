#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs, requiredArg } from "./args.js";
import { bodyArg, bodyOptions, TODO_WRITER_OPTIONS, todoActor, todoPlaces } from "./todoArgs.js";
import { addTodo } from "../todos/todoCommands.js";

/** Makes the change and returns what the command reports, without printing; MCP and the review UI call this too. */
async function execute(args: ParsedArgs) {
  return addTodo({
    title: requiredArg(args, "title"),
    body: await bodyArg(args),
    ...todoActor(args),
    ...todoPlaces(args),
  });
}

async function main(args: ParsedArgs): Promise<void> {
  const result = await execute(args);

  console.log("Added todo.");
  console.log(`- todo: ${result.todoId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "add-todo",
  summary: "Add a todo: a reminder kept outside the product model.",
  details: "The todo starts open. Give a body of more than one line with --body-file.",
  options: [
    { name: "title", value: "TEXT", description: "What the todo is about, in one line.", required: true },
    ...bodyOptions("More about the todo, in Markdown."),
    ...TODO_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
