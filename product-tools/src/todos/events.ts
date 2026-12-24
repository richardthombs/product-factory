// SPDX-License-Identifier: GPL-3.0-or-later
import { z } from "zod";

/**
 * The format version written into every todo event. Todo events have their own
 * format, separate from product events, so either can change without the other.
 */
export const TODO_EVENT_FORMAT_VERSION = 1;

const isoTimestamp = z
  .string()
  .datetime({ message: "must be a UTC timestamp ending in Z, such as 2026-06-01T09:00:00.000Z" });

const actorSchema = z.object({
  type: z.enum(["agent", "human", "system"]),
  id: z.string().min(1),
});

const eventIdSchema = z.string().regex(/^EVT-[A-Z0-9-]+$/);
export const todoIdSchema = z.string().regex(/^TODO-\d+$/, { message: "must be TODO- followed by a number, such as TODO-001" });

const titleSchema = z.string().refine((value) => value.trim().length > 0, { message: "must not be empty" });
const bodySchema = z.string().refine((value) => value.trim().length > 0, { message: "must not be empty; leave it out instead" });

const todoAddedPayloadSchema = z
  .object({
    todo_id: todoIdSchema,
    title: titleSchema,
    body: bodySchema.optional(),
  })
  .strict();

function todoEventSchema<Type extends string, Payload extends z.ZodTypeAny>(type: Type, payload: Payload) {
  return z
    .object({
      format_version: z.literal(TODO_EVENT_FORMAT_VERSION),
      id: eventIdSchema,
      type: z.literal(type),
      occurred_at: isoTimestamp,
      actor: actorSchema,
      payload,
    })
    .strict();
}

export const todoAddedEventSchema = todoEventSchema("TodoAdded", todoAddedPayloadSchema);

export const anyTodoEventSchema = z.discriminatedUnion("type", [todoAddedEventSchema]);

export type TodoEvent = z.infer<typeof anyTodoEventSchema>;
export type TodoEventType = TodoEvent["type"];

/** A todo event and the file it was read from. */
export type LoadedTodoEvent = { path: string; event: TodoEvent };

export function parseTodoEvent(value: unknown): TodoEvent {
  return anyTodoEventSchema.parse(value);
}
