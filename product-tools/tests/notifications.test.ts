import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { channelAddress, MAX_SOCKET_PATH_LENGTH } from "../src/notifications/channel.js";
import { ChannelInUseError, startNotificationHub, subscribeToNotifications, type NotificationHub, type Subscription } from "../src/notifications/hub.js";
import { NOTIFICATION_SCHEMA_VERSION, type Notification } from "../src/notifications/messages.js";
import { notifyEventsAppended, publishNotification, PUBLISH_TIMEOUT_MS } from "../src/notifications/publish.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** A temporary repository folder, with the paths the commands use. */
async function tempRepository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "notifications-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const eventsRoot = path.join(root, "product-events");
  const modelRoot = path.join(root, "product-model");
  return { root, eventsRoot, modelRoot, common: { eventsRoot, modelRoot, actorId: "test", actorType: "agent" as const } };
}

async function hubFor(root: string): Promise<NotificationHub> {
  const hub = await startNotificationHub(root);
  cleanups.push(() => hub.close());
  return hub;
}

async function subscriberFor(root: string): Promise<{ received: Notification[]; subscription: Subscription }> {
  const received: Notification[] = [];
  const subscription = await subscribeToNotifications(root, (notification) => received.push(notification));
  cleanups.push(() => subscription.close());
  return { received, subscription };
}

/** Connects to a hub as a subscriber and keeps every raw line it sends, including the confirmation. */
function rawSubscriber(root: string): Promise<{ lines: string[] }> {
  return new Promise((resolve, reject) => {
    const lines: string[] = [];
    let buffered = "";
    const socket = net.createConnection(channelAddress(root));
    cleanups.push(() => void socket.destroy());
    socket.setEncoding("utf8");
    socket.once("error", reject);
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      const parts = buffered.split("\n");
      buffered = parts.pop()!;
      for (const line of parts) {
        if (line.includes('"subscribed"')) {
          resolve({ lines });
        } else {
          lines.push(line);
        }
      }
    });
    socket.once("connect", () => socket.write(`${JSON.stringify({ schema_version: 1, type: "subscribe" })}\n`));
  });
}

async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for the condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function eventFileExists(eventsRoot: string, eventId: string): boolean {
  if (!existsSync(eventsRoot)) {
    return false;
  }
  return readdirSync(eventsRoot, { recursive: true }).some((entry) => path.basename(String(entry)).startsWith(`${eventId}-`));
}

function sampleNotification(root: string): Notification {
  return { schema_version: NOTIFICATION_SCHEMA_VERSION, type: "events_appended", repository_root: root, event_ids: ["EVT-20260601-0001"] };
}

describe("event notifications", () => {
  it("sends one single-line JSON notification per command, naming the events it wrote, after they are written [TEST-201]", async () => {
    const { root, eventsRoot, common } = await tempRepository();
    await createProduct({ ...common, name: "Example", description: "Example product.", occurredAt: "2026-06-01T09:00:00.000Z" });
    await hubFor(root);
    const raw = await rawSubscriber(root);
    const filesExistedOnArrival: boolean[] = [];
    await subscribeToNotifications(root, (notification) => {
      if (notification.type === "events_appended") {
        filesExistedOnArrival.push(notification.event_ids.every((id) => eventFileExists(eventsRoot, id)));
      }
    }).then((subscription) => cleanups.push(() => subscription.close()));

    const capability = await createCapability({ ...common, name: "Export", description: "Export documents.", occurredAt: "2026-06-01T10:00:00.000Z" });
    const feature = await createFeature({
      ...common,
      capabilityId: capability.capabilityId,
      name: "Export to Markdown",
      description: "Exports requirements as Markdown.",
      requirementDescription: "The system shall export requirements as Markdown.",
      acceptanceCriterionTexts: ["Given requirements, when exported, then Markdown is returned.", "Given Markdown, when opened, then headings show."],
      occurredAt: "2026-06-01T11:00:00.000Z",
    });

    await waitFor(() => raw.lines.length >= 2 && filesExistedOnArrival.length >= 2);
    await pause(100);
    expect(raw.lines).toHaveLength(2);
    expect(raw.lines.map((line) => JSON.parse(line))).toEqual([
      { schema_version: 1, type: "events_appended", repository_root: root, event_ids: [capability.eventId] },
      { schema_version: 1, type: "events_appended", repository_root: root, event_ids: feature.eventIds },
    ]);
    expect(feature.eventIds).toHaveLength(4);
    expect(filesExistedOnArrival).toEqual([true, true]);
  });

  it("lets a command succeed quickly and quietly when no hub is listening [TEST-202]", async () => {
    const { eventsRoot, common } = await tempRepository();
    await createProduct({ ...common, name: "Example", description: "Example product.", occurredAt: "2026-06-01T09:00:00.000Z" });

    const result = await createCapability({ ...common, name: "Export", description: "Export documents.", occurredAt: "2026-06-01T10:00:00.000Z" });
    expect(eventFileExists(eventsRoot, result.eventId)).toBe(true);

    const started = performance.now();
    const delivered = await notifyEventsAppended(eventsRoot, [result.eventId]);
    expect(delivered).toBe(false);
    expect(performance.now() - started).toBeLessThanOrEqual(PUBLISH_TIMEOUT_MS);
  });

  it("returns within the time limit, without throwing, when the listener never reads [TEST-203]", async () => {
    const { root } = await tempRepository();
    const address = channelAddress(path.join(root, "unread"));
    const accepted = new Set<net.Socket>();
    const silent = net.createServer((socket) => {
      accepted.add(socket);
      socket.pause();
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => silent.listen(address, resolve));
    cleanups.push(() => new Promise<void>((resolve) => {
      // Open connections would keep close() waiting.
      for (const socket of accepted) socket.destroy();
      silent.close(() => resolve());
    }));

    const started = performance.now();
    await expect(publishNotification(sampleNotification(root), { address })).resolves.toEqual(expect.any(Boolean));
    expect(performance.now() - started).toBeLessThanOrEqual(PUBLISH_TIMEOUT_MS + 50);
  });

  it("publishes nothing when a command fails and removes the events it wrote [TEST-204]", async () => {
    const { root, eventsRoot, common } = await tempRepository();
    await createProduct({ ...common, name: "Example", description: "Example product.", occurredAt: "2026-06-01T09:00:00.000Z" });
    await hubFor(root);
    const { received } = await subscriberFor(root);

    // A file where the model folder should be makes the rebuild fail after the event is written.
    const blockedModelRoot = path.join(root, "model-is-a-file");
    await writeFile(blockedModelRoot, "not a folder", "utf8");
    await expect(
      createCapability({ ...common, modelRoot: blockedModelRoot, name: "Export", description: "Export documents.", occurredAt: "2026-06-01T10:00:00.000Z" }),
    ).rejects.toThrow();

    await pause(300);
    expect(received).toEqual([]);
    const eventFiles = readdirSync(eventsRoot, { recursive: true }).filter((entry) => String(entry).endsWith(".yaml"));
    expect(eventFiles).toHaveLength(1);
  });

  it("derives a stable, per-repository named pipe on Windows and a short Unix socket path elsewhere [TEST-205]", () => {
    const windowsRoots = ["C:\\dev\\product-factory", "C:\\dev\\product-factory-worktree", "D:\\work\\product-factory"];
    const windows = windowsRoots.map((root) => channelAddress(root, { platform: "win32" }));
    for (const address of windows) {
      expect(address).toMatch(/^\\\\\.\\pipe\\product-factory-[0-9a-f]{16}$/);
    }
    expect(new Set(windows).size).toBe(windowsRoots.length);
    expect(channelAddress("C:\\dev\\product-factory", { platform: "win32" })).toBe(windows[0]);
    // Windows paths are case-insensitive.
    expect(channelAddress("c:\\DEV\\Product-Factory", { platform: "win32" })).toBe(windows[0]);

    const longRoot = `/home/someone/${"very-long-folder-name/".repeat(20)}product-factory`;
    for (const platform of ["darwin", "linux"] as const) {
      const tmpdir = platform === "darwin" ? "/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T" : "/tmp";
      const unixRoots = ["/home/someone/product-factory", "/home/someone/product-factory-worktree", longRoot];
      const unix = unixRoots.map((root) => channelAddress(root, { platform, tmpdir }));
      for (const address of unix) {
        expect(address).toMatch(/^\/.*\/product-factory-[0-9a-f]{16}\.sock$/);
        expect(address.length).toBeLessThanOrEqual(MAX_SOCKET_PATH_LENGTH);
      }
      expect(new Set(unix).size).toBe(unixRoots.length);
      expect(channelAddress(longRoot, { platform, tmpdir })).toBe(unix[2]);
    }

    // A temporary folder too long for a socket path falls back to /tmp.
    const fallback = channelAddress("/home/someone/product-factory", { platform: "linux", tmpdir: `/${"x".repeat(120)}` });
    expect(fallback).toMatch(/^\/tmp\/product-factory-[0-9a-f]{16}\.sock$/);
  });

  it("keeps each repository's notifications on its own channel [TEST-206]", async () => {
    const first = await tempRepository();
    const second = await tempRepository();
    await hubFor(first.root);
    await hubFor(second.root);
    const firstSubscriber = await subscriberFor(first.root);
    const secondSubscriber = await subscriberFor(second.root);

    await createProduct({ ...first.common, name: "First", description: "First product.", occurredAt: "2026-06-01T09:00:00.000Z" });

    await waitFor(() => firstSubscriber.received.length === 1);
    await pause(200);
    expect(firstSubscriber.received).toHaveLength(1);
    expect(secondSubscriber.received).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("removes a socket file left by a hub that exited and listens [TEST-207]", async () => {
    const { root } = await tempRepository();
    const address = channelAddress(root);

    // A hub killed without warning leaves its socket file behind.
    const child = spawn(process.execPath, ["-e", `require("node:net").createServer().listen(${JSON.stringify(address)}, () => console.log("ready"))`], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
    expect(existsSync(address)).toBe(true);

    await hubFor(root);
    const { received } = await subscriberFor(root);
    await publishNotification(sampleNotification(root));
    await waitFor(() => received.length === 1);
  });

  it("forwards each notification once to every subscriber and nothing back to the publisher [TEST-208]", async () => {
    const { root } = await tempRepository();
    await hubFor(root);
    const first = await subscriberFor(root);
    const second = await subscriberFor(root);

    const publisherReceived: string[] = [];
    const publisher = net.createConnection(channelAddress(root));
    cleanups.push(() => void publisher.destroy());
    publisher.setEncoding("utf8");
    publisher.on("data", (chunk: string) => publisherReceived.push(chunk));
    await new Promise<void>((resolve) => publisher.once("connect", () => resolve()));
    publisher.write(`${JSON.stringify(sampleNotification(root))}\n`);

    await waitFor(() => first.received.length === 1 && second.received.length === 1);
    await pause(200);
    expect(first.received).toEqual([sampleNotification(root)]);
    expect(second.received).toEqual([sampleNotification(root)]);
    expect(publisherReceived).toEqual([]);
  });

  it("refuses to start a second hub for the same repository and leaves the first running [TEST-209]", async () => {
    const { root } = await tempRepository();
    await hubFor(root);
    const { received } = await subscriberFor(root);

    const second = startNotificationHub(root);
    await expect(second).rejects.toBeInstanceOf(ChannelInUseError);
    await expect(second).rejects.toThrow(/already in use/);

    await publishNotification(sampleNotification(root));
    await waitFor(() => received.length === 1);
  });
});
