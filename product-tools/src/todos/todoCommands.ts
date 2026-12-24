// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { notifyTodoEventsAppended } from "../notifications/publish.js";
import { allocateOccurredAt } from "../util/eventTime.js";
import { nextEntityId, nextEventId } from "../util/ids.js";
import { slugify } from "../util/slug.js";
import { TODO_EVENT_FORMAT_VERSION, type LoadedTodoEvent, type TodoEvent } from "./events.js";
import { renderTodoList } from "./renderTodoList.js";
import { replayTodos, type Todo } from "./replayTodos.js";
import { statusMoveRefusal, TODO_STATUS_MOVES, type TodoStatus, type TodoStatusEventType } from "./statuses.js";
import { validateTodoEvents } from "./validateTodoEvents.js";

/** Where a repository keeps its todos: the todo events folder and the generated todo list. */
export type TodoPlaces = {
  /** The repository root, which the todo list names the events folder from. */
  root: string;
  todoEventsRoot: string;
  todoListFile: string;
};

/** Who made a change, as the product commands record it. */
export type TodoActorOptions = {
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  occurredAt?: string;
};

export type TodoChangeResult = {
  todoId: string;
  eventId: string;
  file: string;
};

/** A todo command refused a change; the message says why, in words a person can act on. */
export class TodoRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TodoRefusal";
  }
}

/** The todo events, after checking they are valid. Throws when they are not, as nothing should be added to an invalid store. */
export async function loadValidTodoEvents(todoEventsRoot: string): Promise<LoadedTodoEvent[]> {
  const validation = await validateTodoEvents(todoEventsRoot);
  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`The todo events are invalid, so nothing can be changed until they are fixed:\n${details}`);
  }
  return validation.events;
}

/** The current todo list, read from valid todo events. */
export async function loadTodos(todoEventsRoot: string): Promise<Todo[]> {
  return replayTodos(await loadValidTodoEvents(todoEventsRoot));
}

/** What the todo list file should hold for these events, or undefined when there are no todo events and so no file. */
export function expectedTodoList(events: LoadedTodoEvent[], places: TodoPlaces): string | undefined {
  if (events.length === 0) {
    return undefined;
  }
  const folder = path.relative(places.root, places.todoEventsRoot).replaceAll("\\", "/");
  return renderTodoList(replayTodos(events), folder);
}

/**
 * Writes the todo list file from the todo events. A repository with no todo
 * events gets no file, so repositories that do not use todos are not given one.
 * Returns whether the file was written.
 */
export async function writeTodoList(events: LoadedTodoEvent[], places: TodoPlaces): Promise<boolean> {
  const content = expectedTodoList(events, places);
  if (content === undefined) {
    return false;
  }
  const current = await readFile(places.todoListFile, "utf8").catch(() => undefined);
  if (current !== content) {
    await mkdir(path.dirname(places.todoListFile), { recursive: true });
    await writeFile(places.todoListFile, content, "utf8");
  }
  return true;
}

/** Validates the todo events and regenerates the todo list file, as rebuild does. */
export async function rebuildTodoList(places: TodoPlaces): Promise<{ todoCount: number; written: boolean }> {
  const events = await loadValidTodoEvents(places.todoEventsRoot);
  return { todoCount: replayTodos(events).length, written: await writeTodoList(events, places) };
}

/** The title as it is recorded: without surrounding white space. Refuses a blank one. */
export function cleanTitle(title: string): string {
  const cleaned = title.replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) {
    throw new TodoRefusal("A todo needs a title; the title given is empty.");
  }
  return cleaned;
}

/** The body as it is recorded: with plain line breaks and no blank lines around it, or undefined when it is blank. */
export function cleanBody(body: string | undefined): string | undefined {
  if (body === undefined) {
    return undefined;
  }
  const cleaned = body.replace(/\r\n?/g, "\n").replace(/^\s*\n/, "").trimEnd();
  return cleaned.trim().length > 0 ? cleaned : undefined;
}

export type AddTodoOptions = TodoPlaces & TodoActorOptions & { title: string; body?: string };

/** Adds an open todo: allocates the next TODO id, writes one TodoAdded event, and regenerates the todo list. */
export async function addTodo(options: AddTodoOptions): Promise<TodoChangeResult> {
  const title = cleanTitle(options.title);
  const body = cleanBody(options.body);
  const events = await loadValidTodoEvents(options.todoEventsRoot);
  const todoId = nextEntityId("TODO", events.flatMap(({ event }) => (event.type === "TodoAdded" ? [event.payload.todo_id] : [])));
  return appendTodoEvent(options, events, (base) => ({
    ...base,
    type: "TodoAdded",
    payload: { todo_id: todoId, title, ...(body !== undefined ? { body } : {}) },
  }));
}

type EventBase = Omit<TodoEvent, "type" | "payload">;

/** The todo with an id, from valid events, or a refusal naming it when there is none. */
function findTodo(events: LoadedTodoEvent[], todoId: string): Todo {
  const todo = replayTodos(events).find((candidate) => candidate.id === todoId.trim().toUpperCase());
  if (!todo) {
    throw new TodoRefusal(`There is no todo ${todoId}.`);
  }
  return todo;
}

export type ChangeTodoOptions = TodoPlaces &
  TodoActorOptions & {
    todoId: string;
    title?: string;
    /** The new body; a blank one removes it, as removeBody does. */
    body?: string;
    removeBody?: boolean;
  };

/**
 * Changes a todo's title, body or both, or removes its body, whatever its
 * status. Records only what differs, and refuses when nothing would change.
 */
export async function changeTodo(options: ChangeTodoOptions): Promise<TodoChangeResult> {
  if (options.removeBody && options.body !== undefined) {
    throw new TodoRefusal("Give a new body or remove the body, not both.");
  }
  if (options.title === undefined && options.body === undefined && !options.removeBody) {
    throw new TodoRefusal("Give a new title, a new body, or remove the body.");
  }
  const events = await loadValidTodoEvents(options.todoEventsRoot);
  const todo = findTodo(events, options.todoId);
  const title = options.title === undefined ? undefined : cleanTitle(options.title);
  const body = options.removeBody ? undefined : cleanBody(options.body);
  const bodyGiven = options.removeBody || options.body !== undefined;

  const newTitle = title !== undefined && title !== todo.title ? title : undefined;
  const newBody = bodyGiven && body !== todo.body ? (body ?? null) : undefined;
  if (newTitle === undefined && newBody === undefined) {
    throw new TodoRefusal(`Nothing would change: ${todo.id} already has that ${title !== undefined && bodyGiven ? "title and body" : title !== undefined ? "title" : "body"}.`);
  }
  return appendTodoEvent(options, events, (base) => ({
    ...base,
    type: "TodoChanged",
    payload: { todo_id: todo.id, ...(newTitle !== undefined ? { title: newTitle } : {}), ...(newBody !== undefined ? { body: newBody } : {}) },
  }));
}

export type MoveTodoOptions = TodoPlaces & TodoActorOptions & { todoId: string };

/** Moves a todo to another status with one of the status events, refusing a todo that is not in the status the move starts from. */
export async function moveTodo(type: TodoStatusEventType, options: MoveTodoOptions): Promise<TodoChangeResult & { status: TodoStatus }> {
  const move = TODO_STATUS_MOVES[type];
  const events = await loadValidTodoEvents(options.todoEventsRoot);
  const todo = findTodo(events, options.todoId);
  if (todo.status !== move.from) {
    throw new TodoRefusal(statusMoveRefusal(todo.id, todo.status, move));
  }
  const result = await appendTodoEvent(options, events, (base) => ({ ...base, type, payload: { todo_id: todo.id } }));
  return { ...result, status: move.to };
}

/**
 * Writes one todo event, regenerates the todo list, and announces the event.
 * If anything fails, the event is removed again and the todo list restored.
 */
export async function appendTodoEvent(
  options: TodoPlaces & TodoActorOptions,
  events: LoadedTodoEvent[],
  build: (base: EventBase) => TodoEvent,
): Promise<TodoChangeResult> {
  const occurredAt = allocateOccurredAt(events, options.occurredAt);
  const event = build({
    format_version: TODO_EVENT_FORMAT_VERSION,
    id: nextEventId(events, occurredAt),
    occurred_at: occurredAt,
    actor: { type: options.actorType ?? "agent", id: options.actorId ?? "todo_keeper" },
  });
  const file = todoEventFilePath(options.todoEventsRoot, event);
  const previousList = await readFile(options.todoListFile, "utf8").catch(() => undefined);
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await writeTodoList(await loadValidTodoEvents(options.todoEventsRoot), options);
  } catch (error) {
    await rm(file, { force: true });
    if (previousList === undefined) {
      await rm(options.todoListFile, { force: true });
    } else {
      await writeFile(options.todoListFile, previousList, "utf8").catch(() => undefined);
    }
    throw error;
  }
  await notifyTodoEventsAppended(options.root, [event.id]);
  return { todoId: event.payload.todo_id, eventId: event.id, file };
}

function todoEventFilePath(todoEventsRoot: string, event: TodoEvent): string {
  const [year, month, day] = event.occurred_at.slice(0, 10).split("-");
  const typeSlug = slugify(event.type.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));
  return path.join(todoEventsRoot, year, month, day, `${event.id}-${typeSlug}.yaml`);
}
