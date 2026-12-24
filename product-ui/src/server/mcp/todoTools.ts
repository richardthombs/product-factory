// SPDX-License-Identifier: GPL-3.0-or-later
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { ChangeCommandSpec } from "../../../../product-tools/src/cli/changeCommands.js";
import { loadTodos } from "../../../../product-tools/src/todos/todoCommands.js";
import { TODO_STATUSES } from "../../../../product-tools/src/todos/statuses.js";
import type { Todo } from "../../../../product-tools/src/todos/replayTodos.js";
import { inputSchemaOf, parsedArgsOf, snakeCase, toolName } from "./changeTools.js";

export type TodoToolsOptions = {
  /** The repository whose todos the tools use. */
  root: string;
  /** Where its todo events are, worked out when a tool is called, so a change to the configuration applies. */
  todoEventsRoot: () => string;
  /** The todo commands, offered as change tools; none when changes are not allowed. */
  commands: readonly ChangeCommandSpec[];
  queue: <T>(work: () => Promise<T>) => Promise<T>;
  /** Called after a change, so open pages and later queries see it. */
  onChange: () => void;
};

/** A todo as tools return it. */
function todoResult(todo: Todo) {
  return {
    id: todo.id,
    title: todo.title,
    ...(todo.body !== undefined ? { body: todo.body } : {}),
    status: todo.status,
    added_at: todo.addedAt,
    changed_at: todo.changedAt,
  };
}

/**
 * list_todos, and a tool for each todo command given. Each change tool runs the
 * command's own code, so it writes the same todo event, with the same checks and
 * refusals, and regenerates the todo list, just as the command does.
 */
export function registerTodoTools(server: McpServer, options: TodoToolsOptions): void {
  server.registerTool(
    "list_todos",
    {
      description: "List the todos: reminders kept outside the product model. Lists the open todos, or those with the status given.",
      inputSchema: z.object({ status: z.enum(TODO_STATUSES).optional().describe("Only todos with this status. Defaults to open.") }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input: { status?: (typeof TODO_STATUSES)[number] }) => {
      try {
        const status = input.status ?? "open";
        const todos = (await loadTodos(options.todoEventsRoot())).filter((todo) => todo.status === status).map(todoResult);
        const value = { status, todos };
        return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
      } catch (error) {
        return { content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }], isError: true };
      }
    },
  );

  for (const spec of options.commands) {
    server.registerTool(
      toolName(spec.name),
      {
        description: `${spec.summary}${spec.details ? ` ${spec.details}` : ""} Works like the ${spec.name} command, writing one todo event and regenerating the todo list.`,
        inputSchema: inputSchemaOf(spec),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async (input: Record<string, unknown>) => {
        try {
          const result = await options.queue(() => spec.execute(parsedArgsOf(spec, input, { "repository-root": options.root, "actor-type": "agent" })));
          options.onChange();
          const value = snakeCase(result);
          return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
        } catch (error) {
          // A refusal by the command, reported in its own words.
          return { content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }], isError: true };
        }
      },
    );
  }
}
