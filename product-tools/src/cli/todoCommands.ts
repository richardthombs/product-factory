// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, hasFlag, type CommandSpec, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { bodyArg, bodyOptions, TODO_WRITER_OPTIONS, todoActor, todoPlaces } from "./todoArgs.js";
import { changeTodo, moveTodo } from "../todos/todoCommands.js";
import { command as addTodoCommand } from "./add-todo.js";
import { TODO_STATUS_MOVES, type TodoStatusEventType } from "../todos/statuses.js";

const TODO_OPTION = { name: "todo", value: "ID", description: "The todo, such as TODO-001.", required: true };

export const changeTodoCommand = defineCommand({
  name: "change-todo",
  summary: "Change a todo's title or body, or remove its body, whatever its status.",
  details: "Records only what differs, and refuses when nothing would change. Give a body of more than one line with --body-file.",
  options: [
    TODO_OPTION,
    { name: "title", value: "TEXT", description: "The new title." },
    ...bodyOptions("The new body, in Markdown."),
    { name: "no-body", description: "Remove the body." },
    ...TODO_WRITER_OPTIONS,
  ],
  async execute(args: ParsedArgs) {
    return changeTodo({
      todoId: requiredArg(args, "todo"),
      title: singleArg(args, "title"),
      body: await bodyArg(args),
      removeBody: hasFlag(args, "no-body"),
      ...todoActor(args),
      ...todoPlaces(args),
    });
  },
  async run(args) {
    const result = await changeTodoCommand.execute!(args);
    report("Changed todo.", result as { todoId: string; eventId: string; file: string });
  },
});

function statusCommand(type: TodoStatusEventType, summary: string): CommandSpec {
  const move = TODO_STATUS_MOVES[type];
  const spec: CommandSpec = defineCommand({
    name: move.command,
    summary,
    details: `Refuses a todo that is not ${move.from}.`,
    options: [TODO_OPTION, ...TODO_WRITER_OPTIONS],
    execute: (args: ParsedArgs) => moveTodo(type, { todoId: requiredArg(args, "todo"), ...todoActor(args), ...todoPlaces(args) }),
    async run(args) {
      const result = (await spec.execute!(args)) as { todoId: string; eventId: string; file: string; status: string };
      report(`${result.todoId} is now ${result.status}.`, result);
    },
  });
  return spec;
}

export const completeTodoCommand = statusCommand("TodoCompleted", "Mark an open todo as done.");
export const reopenTodoCommand = statusCommand("TodoReopened", "Reopen a done todo.");
export const dropTodoCommand = statusCommand("TodoDropped", "Drop an open todo that no longer needs doing.");
export const recoverTodoCommand = statusCommand("TodoRecovered", "Recover a dropped todo, making it open again.");

/** Every command that changes the todo list. The MCP server and the review UI offer each of them. */
export const TODO_CHANGE_COMMANDS: ReadonlyArray<CommandSpec & { execute: NonNullable<CommandSpec["execute"]> }> = [
  addTodoCommand,
  changeTodoCommand,
  completeTodoCommand,
  reopenTodoCommand,
  dropTodoCommand,
  recoverTodoCommand,
].map((spec) => {
  if (!spec.execute) {
    throw new Error(`${spec.name} cannot make its change without printing`);
  }
  return spec as CommandSpec & { execute: NonNullable<CommandSpec["execute"]> };
});

function report(heading: string, result: { todoId: string; eventId: string; file: string }): void {
  console.log(heading);
  console.log(`- todo: ${result.todoId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}
