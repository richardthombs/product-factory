// SPDX-License-Identifier: LGPL-3.0-or-later
import net from "node:net";
import { channelAddress, repositoryRootForEvents } from "./channel.js";
import { NOTIFICATION_SCHEMA_VERSION, serialiseMessage, type Notification } from "./messages.js";

/** Longest a publisher waits for the channel before giving up. */
export const PUBLISH_TIMEOUT_MS = 200;

export type PublishOptions = {
  timeoutMs?: number;
  /** Channel to publish on. Defaults to the address derived from the notification's repository root. */
  address?: string;
};

/**
 * Sends one notification to the hub on the repository's channel. Notifications
 * are a convenience: if no hub is listening, or the channel does not respond in
 * time, this gives up quietly. It never throws. Resolves true if the
 * notification was handed to the channel.
 */
export function publishNotification(notification: Notification, options: PublishOptions = {}): Promise<boolean> {
  const address = options.address ?? channelAddress(notification.repository_root);
  const timeoutMs = options.timeoutMs ?? PUBLISH_TIMEOUT_MS;

  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection(address);
    const finish = (delivered: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(delivered);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);

    socket.once("error", () => finish(false));
    socket.once("connect", () => {
      socket.end(serialiseMessage(notification), () => finish(true));
    });
  });
}

/** Announces todo events that a todo command has written, after it regenerated the todo list. */
export function notifyTodoEventsAppended(repositoryRoot: string, eventIds: string[], options: PublishOptions = {}): Promise<boolean> {
  return publishNotification(
    { schema_version: NOTIFICATION_SCHEMA_VERSION, type: "todo_events_appended", repository_root: repositoryRoot, event_ids: eventIds },
    options,
  );
}

/** Announces events that a command has written and projected. */
export function notifyEventsAppended(eventsRoot: string, eventIds: string[], options: PublishOptions = {}): Promise<boolean> {
  return publishNotification(
    {
      schema_version: NOTIFICATION_SCHEMA_VERSION,
      type: "events_appended",
      repository_root: repositoryRootForEvents(eventsRoot),
      event_ids: eventIds,
    },
    options,
  );
}
