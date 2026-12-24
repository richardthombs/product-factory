// SPDX-License-Identifier: GPL-3.0-or-later
import { readFile } from "node:fs/promises";
import YAML from "yaml";
import { ZodError } from "zod";
import { compareTimestamps } from "../util/eventTime.js";
import { listFilesRecursive } from "../util/fs.js";
import { compareEventIds } from "../validation/validateEvents.js";
import type { ValidationError } from "../validation/types.js";
import { parseTodoEvent, type LoadedTodoEvent } from "./events.js";
import { statusMoveRefusal, TODO_STATUS_MOVES, type TodoStatus } from "./statuses.js";

export type TodoValidationResult = {
  /** Every todo event that could be read, in replay order. */
  events: LoadedTodoEvent[];
  errors: ValidationError[];
};

/** Replay order for todo events, as for product events: occurred_at as a point in time, then event id. */
export function compareTodoEvents(a: LoadedTodoEvent, b: LoadedTodoEvent): number {
  return compareTimestamps(a.event.occurred_at, b.event.occurred_at) || compareEventIds(a.event.id, b.event.id);
}

/**
 * Reads every todo event in a folder and checks it against its schema and the
 * todo store's rules. A folder that does not exist holds no todo events.
 */
export async function validateTodoEvents(todoEventsRoot: string): Promise<TodoValidationResult> {
  let files: string[];
  try {
    files = (await listFilesRecursive(todoEventsRoot)).filter((file) => /\.ya?ml$/i.test(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { events: [], errors: [] };
    }
    throw new Error(`Could not read the todo events folder '${todoEventsRoot}': ${error instanceof Error ? error.message : String(error)}`);
  }

  const events: LoadedTodoEvent[] = [];
  const errors: ValidationError[] = [];
  for (const file of files.sort()) {
    try {
      events.push({ path: file, event: parseTodoEvent(YAML.parse(await readFile(file, "utf8"))) });
    } catch (error) {
      if (error instanceof ZodError) {
        errors.push(...error.issues.map((issue) => ({ path: file, message: `${issue.path.join(".") || "root"}: ${issue.message}` })));
      } else {
        errors.push({ path: file, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  events.sort(compareTodoEvents);
  errors.push(...todoStoreRuleErrors(events));
  return { events, errors };
}

/**
 * Rules across events: each event id is used once, each todo is added once,
 * before anything else happens to it, and each status move starts from the only
 * status it can: complete and drop from open, reopen from done, recover from dropped.
 */
function todoStoreRuleErrors(events: LoadedTodoEvent[]): ValidationError[] {
  const errors: ValidationError[] = [];
  const eventIds = new Set<string>();
  const statuses = new Map<string, TodoStatus>();
  for (const { path, event } of events) {
    if (eventIds.has(event.id)) {
      errors.push({ path, message: `event id ${event.id} is used by more than one todo event` });
    }
    eventIds.add(event.id);
    const todoId = event.payload.todo_id;
    const status = statuses.get(todoId);
    if (event.type === "TodoAdded") {
      if (status !== undefined) {
        errors.push({ path, message: `${event.id} adds ${todoId}, which was already added` });
      } else {
        statuses.set(todoId, "open");
      }
    } else if (status === undefined) {
      errors.push({ path, message: `${event.id} refers to ${todoId}, which has not been added` });
    } else if (event.type !== "TodoChanged") {
      const move = TODO_STATUS_MOVES[event.type];
      if (status !== move.from) {
        errors.push({ path, message: `${event.id} breaks a status rule. ${statusMoveRefusal(todoId, status, move)}` });
      } else {
        statuses.set(todoId, move.to);
      }
    }
  }
  return errors;
}
