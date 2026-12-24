// SPDX-License-Identifier: LGPL-3.0-or-later
import type { Socket } from "node:net";

export const NOTIFICATION_SCHEMA_VERSION = 1;

/** Sent after a product-tools command has written events and rebuilt the model. */
export type EventsAppendedNotification = {
  schema_version: typeof NOTIFICATION_SCHEMA_VERSION;
  type: "events_appended";
  repository_root: string;
  event_ids: string[];
};

/** Sent by a test reporter after it has written the last event of a test run. */
export type TestRunFinishedNotification = {
  schema_version: typeof NOTIFICATION_SCHEMA_VERSION;
  type: "test_run_finished";
  repository_root: string;
  run_id: string;
};

/** Sent by fetch-test-results after it has copied runs from configured sources into test-events. */
export type TestRunsImportedNotification = {
  schema_version: typeof NOTIFICATION_SCHEMA_VERSION;
  type: "test_runs_imported";
  repository_root: string;
  run_ids: string[];
};

/** Sent after a todo command has written todo events and regenerated the todo list. */
export type TodoEventsAppendedNotification = {
  schema_version: typeof NOTIFICATION_SCHEMA_VERSION;
  type: "todo_events_appended";
  repository_root: string;
  event_ids: string[];
};

export type Notification = EventsAppendedNotification | TestRunFinishedNotification | TestRunsImportedNotification | TodoEventsAppendedNotification;

/** Sent by a subscriber when it connects, so the hub forwards notifications to it. */
export type SubscribeMessage = {
  schema_version: typeof NOTIFICATION_SCHEMA_VERSION;
  type: "subscribe";
};

/** Sent by the hub once a subscriber is registered; notifications published after this reach it. */
export type SubscribedMessage = {
  schema_version: typeof NOTIFICATION_SCHEMA_VERSION;
  type: "subscribed";
};

export type ChannelMessage = Notification | SubscribeMessage | SubscribedMessage;

/** Every message is one line of JSON. */
export function serialiseMessage(message: ChannelMessage): string {
  return `${JSON.stringify(message)}\n`;
}

/** Returns the message on a line, or undefined if the line is not a message this version understands. */
export function parseMessage(line: string): ChannelMessage | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const message = value as Record<string, unknown>;
  if (message.schema_version !== NOTIFICATION_SCHEMA_VERSION) {
    return undefined;
  }
  switch (message.type) {
    case "subscribe":
    case "subscribed":
      return { schema_version: NOTIFICATION_SCHEMA_VERSION, type: message.type };
    case "events_appended":
    case "todo_events_appended":
      return typeof message.repository_root === "string"
        && Array.isArray(message.event_ids)
        && message.event_ids.every((id) => typeof id === "string")
        ? (message as EventsAppendedNotification | TodoEventsAppendedNotification)
        : undefined;
    case "test_run_finished":
      return typeof message.repository_root === "string" && typeof message.run_id === "string"
        ? (message as TestRunFinishedNotification)
        : undefined;
    case "test_runs_imported":
      return typeof message.repository_root === "string"
        && Array.isArray(message.run_ids)
        && message.run_ids.every((id) => typeof id === "string")
        ? (message as TestRunsImportedNotification)
        : undefined;
    default:
      return undefined;
  }
}

/** Longest line accepted from a connection; anything longer closes it. */
const MAX_LINE_LENGTH = 1024 * 1024;

/** Calls onLine for each complete line received on the socket. */
export function readLines(socket: Socket, onLine: (line: string) => void): void {
  let buffered = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffered += chunk;
    let newline = buffered.indexOf("\n");
    while (newline >= 0) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line.length > 0) {
        onLine(line);
      }
      newline = buffered.indexOf("\n");
    }
    if (buffered.length > MAX_LINE_LENGTH) {
      socket.destroy();
    }
  });
}
