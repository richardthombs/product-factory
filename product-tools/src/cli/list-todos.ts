#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, hasFlag, runIfMain, type ParsedArgs } from "./args.js";
import { REPOSITORY_ROOT_OPTIONS, todoPlaces } from "./todoArgs.js";
import { loadTodos } from "../todos/todoCommands.js";
import type { Todo } from "../todos/replayTodos.js";

/** The todos the command lists: the open ones, or every one with --all. */
export async function listedTodos(args: ParsedArgs): Promise<Todo[]> {
  const todos = await loadTodos(todoPlaces(args).todoEventsRoot);
  return hasFlag(args, "all") ? todos : todos.filter((todo) => todo.status === "open");
}

async function main(args: ParsedArgs): Promise<void> {
  const todos = await listedTodos(args);
  const all = hasFlag(args, "all");
  if (todos.length === 0) {
    console.log(all ? "There are no todos." : "There are no open todos.");
    return;
  }
  for (const todo of todos) {
    console.log(`${todo.id} [${todo.status}] ${todo.title}`);
  }
}

export const command = defineCommand({
  name: "list-todos",
  summary: "List the open todos, or every todo with --all.",
  options: [{ name: "all", description: "List done and dropped todos too." }, ...REPOSITORY_ROOT_OPTIONS],
  run: main,
});

runIfMain(import.meta.url, command);
