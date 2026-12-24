// SPDX-License-Identifier: GPL-3.0-or-later
import { replayTodos } from "../../../product-tools/src/todos/replayTodos.js";
import { validateTodoEvents } from "../../../product-tools/src/todos/validateTodoEvents.js";
import type { TodoListView } from "../contract/projectionViewModel.js";
import { markdownToHtml } from "./markdown.js";

/** The todo list for the review page, read from the todo events folder, with each body rendered as HTML. */
export async function buildTodoListView(todoEventsRoot: string): Promise<TodoListView> {
  try {
    const { events, errors } = await validateTodoEvents(todoEventsRoot);
    if (errors.length > 0) {
      return { status: "invalid", errors: errors.map(({ path, message }) => ({ path, message })) };
    }
    return {
      status: "ok",
      todos: replayTodos(events).map((todo) => ({
        id: todo.id,
        title: todo.title,
        ...(todo.body !== undefined ? { body: todo.body, bodyHtml: markdownToHtml(todo.body) } : {}),
        status: todo.status,
        addedAt: todo.addedAt,
        changedAt: todo.changedAt,
      })),
    };
  } catch (error) {
    return { status: "invalid", errors: [{ path: todoEventsRoot, message: error instanceof Error ? error.message : String(error) }] };
  }
}
