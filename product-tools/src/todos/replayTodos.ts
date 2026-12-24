// SPDX-License-Identifier: GPL-3.0-or-later
import type { LoadedTodoEvent } from "./events.js";
import { compareTodoEvents } from "./validateTodoEvents.js";

/** Where a todo is: still to do, done, or dropped without being done. */
export const TODO_STATUSES = ["open", "done", "dropped"] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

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
    }
  }
  return [...todos.values()].sort((a, b) => todoNumber(a.id) - todoNumber(b.id));
}

function todoNumber(id: string): number {
  return Number(id.slice("TODO-".length));
}
