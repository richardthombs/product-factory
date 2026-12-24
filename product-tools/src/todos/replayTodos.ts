// SPDX-License-Identifier: GPL-3.0-or-later
import type { LoadedTodoEvent } from "./events.js";
import { TODO_STATUS_MOVES, type TodoStatus } from "./statuses.js";
import { compareTodoEvents } from "./validateTodoEvents.js";

export { TODO_STATUSES, type TodoStatus } from "./statuses.js";

export type Todo = {
  id: string;
  title: string;
  /** Markdown, or undefined when the todo has none. */
  body?: string;
  status: TodoStatus;
  /** When the todo was added. */
  addedAt: string;
  /** When the todo last changed, including its status; when it was added if it never has. */
  changedAt: string;
  /** The last event that changed it. */
  lastEventId: string;
};

/**
 * Replays todo events into the current todo list, in id order. Events are
 * replayed by time, then id, whatever order they are given in, so the same
 * events always give the same list. Expects events that passed validation.
 */
export function replayTodos(events: LoadedTodoEvent[]): Todo[] {
  const todos = new Map<string, Todo>();
  for (const { event } of [...events].sort(compareTodoEvents)) {
    switch (event.type) {
      case "TodoAdded":
        todos.set(event.payload.todo_id, {
          id: event.payload.todo_id,
          title: event.payload.title,
          ...(event.payload.body !== undefined ? { body: event.payload.body } : {}),
          status: "open",
          addedAt: event.occurred_at,
          changedAt: event.occurred_at,
          lastEventId: event.id,
        });
        break;
      case "TodoChanged": {
        const todo = todos.get(event.payload.todo_id);
        if (!todo) break;
        if (event.payload.title !== undefined) todo.title = event.payload.title;
        if (event.payload.body === null) delete todo.body;
        else if (event.payload.body !== undefined) todo.body = event.payload.body;
        todo.changedAt = event.occurred_at;
        todo.lastEventId = event.id;
        break;
      }
      default: {
        const todo = todos.get(event.payload.todo_id);
        if (!todo) break;
        todo.status = TODO_STATUS_MOVES[event.type].to;
        todo.changedAt = event.occurred_at;
        todo.lastEventId = event.id;
      }
    }
  }
  return [...todos.values()].sort((a, b) => todoNumber(a.id) - todoNumber(b.id));
}

function todoNumber(id: string): number {
  return Number(id.slice("TODO-".length));
}
