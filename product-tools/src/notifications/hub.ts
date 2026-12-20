// SPDX-License-Identifier: GPL-3.0-or-later
import { unlink } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { channelAddress } from "./channel.js";
import { NOTIFICATION_SCHEMA_VERSION, parseMessage, readLines, serialiseMessage, type Notification } from "./messages.js";

export class ChannelInUseError extends Error {
  readonly address: string;

  constructor(repositoryRoot: string, address: string) {
    super(`The notification channel for '${repositoryRoot}' is already in use by another hub (${address}).`);
    this.name = "ChannelInUseError";
    this.address = address;
  }
}

export type NotificationListener = (notification: Notification) => void;

export type NotificationHub = {
  repositoryRoot: string;
  address: string;
  /** Calls the listener for every notification the hub forwards. Returns a function that removes it. */
  onNotification(listener: NotificationListener): () => void;
  close(): Promise<void>;
};

export type HubOptions = {
  /** Channel to listen on. Defaults to the address derived from the repository root. */
  address?: string;
};

/**
 * Starts the notification hub for a repository: it accepts publisher and
 * subscriber connections on the repository's channel and forwards each
 * notification to every subscriber, and to listeners in this process.
 *
 * Only one hub can listen on a channel. If another hub is running, this fails
 * with ChannelInUseError and the running hub is unaffected. A Unix domain
 * socket left behind by a hub that exited is removed first.
 */
export async function startNotificationHub(repositoryRoot: string, options: HubOptions = {}): Promise<NotificationHub> {
  const root = path.resolve(repositoryRoot);
  const address = options.address ?? channelAddress(root);
  const subscribers = new Set<net.Socket>();
  const connections = new Set<net.Socket>();
  const listeners = new Set<NotificationListener>();

  const server = net.createServer((socket) => {
    connections.add(socket);
    socket.on("error", () => undefined);
    socket.on("close", () => {
      connections.delete(socket);
      subscribers.delete(socket);
    });
    readLines(socket, (line) => {
      const message = parseMessage(line);
      if (!message) {
        return;
      }
      if (message.type === "subscribe") {
        subscribers.add(socket);
        socket.write(serialiseMessage({ schema_version: NOTIFICATION_SCHEMA_VERSION, type: "subscribed" }));
        return;
      }
      if (message.type !== "subscribed") {
        forward(message, socket);
      }
    });
  });

  function forward(notification: Notification, sender: net.Socket): void {
    const line = serialiseMessage(notification);
    for (const subscriber of subscribers) {
      if (subscriber !== sender && !subscriber.destroyed) {
        subscriber.write(line);
      }
    }
    for (const listener of listeners) {
      try {
        listener(notification);
      } catch {
        // A failing listener must not stop the others.
      }
    }
  }

  try {
    await listen(server, address);
  } catch (error) {
    if (!isAddressInUse(error)) {
      throw error;
    }
    // Named pipes disappear with their process; only Unix sockets can be left behind.
    if (process.platform === "win32" || (await isChannelListening(address))) {
      throw new ChannelInUseError(root, address);
    }
    await unlink(address).catch(() => undefined);
    await listen(server, address);
  }

  return {
    repositoryRoot: root,
    address,
    onNotification(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      listeners.clear();
      for (const socket of connections) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export type Subscription = {
  /** Resolves when the connection to the hub closes, for any reason. */
  closed: Promise<void>;
  close(): void;
};

/**
 * Connects to the hub on a repository's channel as a subscriber. Resolves once
 * the hub confirms the subscription, so every notification published after
 * that is received. Rejects if no hub is listening.
 */
export function subscribeToNotifications(
  repositoryRoot: string,
  listener: NotificationListener,
  options: HubOptions = {},
): Promise<Subscription> {
  const address = options.address ?? channelAddress(path.resolve(repositoryRoot));

  return new Promise((resolve, reject) => {
    const socket = net.createConnection(address);
    const closed = new Promise<void>((resolveClosed) => socket.once("close", () => resolveClosed()));
    const subscription: Subscription = { closed, close: () => socket.destroy() };
    let confirmed = false;
    socket.once("error", reject);
    void closed.then(() => {
      if (!confirmed) {
        reject(new Error(`The notification hub at ${address} closed the connection before confirming the subscription.`));
      }
    });
    socket.once("connect", () => {
      socket.off("error", reject);
      socket.on("error", () => undefined);
      readLines(socket, (line) => {
        const message = parseMessage(line);
        if (!message || message.type === "subscribe") {
          return;
        }
        if (message.type === "subscribed") {
          confirmed = true;
          resolve(subscription);
          return;
        }
        listener(message);
      });
      socket.write(serialiseMessage({ schema_version: NOTIFICATION_SCHEMA_VERSION, type: "subscribe" }));
    });
  });
}

export type NotificationReceiver = {
  /** Whether this process is running the hub, or subscribing to another process's hub. */
  role(): "hub" | "subscriber" | "none";
  close(): Promise<void>;
};

/**
 * Receives a repository's notifications whichever way is available: by running
 * the hub, or, if another process already runs it, by subscribing to that hub.
 * If that other process exits, this one takes over as the hub.
 */
export async function receiveNotifications(
  repositoryRoot: string,
  listener: NotificationListener,
  options: HubOptions & { retryMs?: number } = {},
): Promise<NotificationReceiver> {
  const retryMs = options.retryMs ?? 500;
  let hub: NotificationHub | undefined;
  let subscription: Subscription | undefined;
  let stopped = false;
  let retryTimer: NodeJS.Timeout | undefined;

  async function connect(): Promise<void> {
    if (stopped) {
      return;
    }
    try {
      hub = await startNotificationHub(repositoryRoot, options);
      hub.onNotification(listener);
      if (stopped) {
        await hub.close();
      }
      return;
    } catch (error) {
      if (!(error instanceof ChannelInUseError)) {
        throw error;
      }
    }

    try {
      subscription = await subscribeToNotifications(repositoryRoot, listener, options);
      if (stopped) {
        subscription.close();
        return;
      }
      void subscription.closed.then(() => {
        subscription = undefined;
        scheduleRetry();
      });
    } catch {
      // The other hub stopped between our attempt to listen and to subscribe.
      scheduleRetry();
    }
  }

  function scheduleRetry(): void {
    if (stopped) {
      return;
    }
    retryTimer = setTimeout(() => {
      connect().catch(() => scheduleRetry());
    }, retryMs);
    retryTimer.unref();
  }

  await connect();

  return {
    role: () => (hub ? "hub" : subscription ? "subscriber" : "none"),
    async close() {
      stopped = true;
      clearTimeout(retryTimer);
      subscription?.close();
      await hub?.close();
    },
  };
}

function listen(server: net.Server, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(address);
  });
}

function isAddressInUse(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "EADDRINUSE";
}

function isChannelListening(address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(address);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
