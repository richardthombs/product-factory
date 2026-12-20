// SPDX-License-Identifier: GPL-3.0-or-later
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";
import { ConfigError } from "../../../product-tools/src/config/config.js";
import { resolveWorkspace, workspaceAt } from "../../../product-tools/src/config/workspace.js";
import { repositoryRootForEvents } from "../../../product-tools/src/notifications/channel.js";
import { receiveNotifications, type NotificationReceiver } from "../../../product-tools/src/notifications/hub.js";
import { replayEvents } from "../../../product-tools/src/projection/replay.js";
import { createGitFactsCache, loadGitFacts, type GitFactsCache } from "../../../product-tools/src/testResults/gitFacts.js";
import { latestAcceptanceCriterionChanges, projectTestResults } from "../../../product-tools/src/testResults/projectResults.js";
import { createTestEventFileCache, readTestEvents, type TestEventFileCache } from "../../../product-tools/src/testResults/reader.js";
import { createEventFileCache, validateEvents, type EventFileCache } from "../../../product-tools/src/validation/validateEvents.js";
import type { ProjectionResponse } from "../contract/projectionViewModel.js";
import { buildProjectionViewModel } from "./buildProjectionViewModel.js";

export const DEFAULT_REVIEW_PORT = 5180;
export const DEFAULT_REVIEW_HOST = "127.0.0.1";
export const PROJECTION_API_PATH = "/api/projection";
/** Server-sent events: the current projection on connection, then a new one after every notification. */
export const PROJECTION_STREAM_PATH = "/api/projection/stream";
export const PROJECTION_STREAM_EVENT = "projection";
const KEEP_ALIVE_MS = 20_000;

/** The product-ui folder. Worked out when needed, so importing this module never depends on how it was loaded. */
const uiRoot = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export type ReviewServerOptions = {
  /** Folder of product event files to project. Defaults to ./product-events. */
  eventsRoot?: string;
  /** Folder of test result files. Defaults to test-events at the checkout root, or PRODUCT_TEST_EVENTS_DIR. */
  testEventsDir?: string;
  host?: string;
  /** Port to listen on. Use 0 to pick a free port. */
  port?: number;
  /** Serve the React UI through Vite. Disable for API-only use, for example in tests. */
  serveUi?: boolean;
  /** Receive event notifications and push new projections to open pages. Defaults to true. */
  liveUpdates?: boolean;
};

export type ReviewServer = {
  url: string;
  port: number;
  /** How this server receives notifications: by running the repository's hub, by subscribing to another server's, or not at all. */
  notificationRole(): "hub" | "subscriber" | "none";
  close(): Promise<void>;
};

/**
 * Projects the event store in memory, straight from the event files. The
 * generated product-model/ folder is never read, so the result reflects events
 * that have not yet been rebuilt. Test results are read from test-events/ on
 * every call, so new runs appear on the next request.
 */
/** What a review server keeps between projections, so that unchanged files and Git history are not read again. */
export type ProjectionCaches = {
  eventFiles: EventFileCache;
  testEventFiles: TestEventFileCache;
  git: GitFactsCache;
};

export function createProjectionCaches(): ProjectionCaches {
  return { eventFiles: createEventFileCache(), testEventFiles: createTestEventFileCache(), git: createGitFactsCache() };
}

export type LoadProjectionOptions = {
  /** What was read on earlier loads; a review server keeps one set. */
  caches?: ProjectionCaches;
  /** Called with the arguments of every Git command run, for example to count them. */
  onGitCommand?: (args: string[]) => void;
};

export async function loadProjection(eventsRoot: string, testEventsDir?: string, options: LoadProjectionOptions = {}): Promise<ProjectionResponse> {
  try {
    const validation = await validateEvents(eventsRoot, { cache: options.caches?.eventFiles });
    if (validation.errors.length > 0) {
      return {
        status: "invalid",
        errors: validation.errors.map(({ path: errorPath, message }) => ({ path: errorPath, message })),
      };
    }

    const state = replayEvents(validation.events);
    // Read on every projection, so edits to the configuration apply without a restart.
    const workspace = workspaceAt(repositoryRootForEvents(eventsRoot));
    const repoRoot = workspace.root;
    const config = workspace.config;
    const folder = testEventsDir ?? workspace.testEvents;
    const read = await readTestEvents(folder, { cache: options.caches?.testEventFiles });
    // Every Git question is asked up front, in a fixed number of commands, without blocking the server.
    const git = await loadGitFacts(
      repoRoot,
      {
        commits: read.events.flatMap(({ event }) => (event.type === "run_started" && event.commit ? [event.commit] : [])),
        paths: latestAcceptanceCriterionChanges(validation.events, repoRoot).values(),
      },
      { onGitCommand: options.onGitCommand, cache: options.caches?.git },
    );
    const branch = git.branch();
    const testResults = projectTestResults({
      read,
      state,
      productEvents: validation.events,
      repoRoot,
      git,
      platforms: config.testResults.platforms,
    });
    return {
      status: "ok",
      projection: buildProjectionViewModel(state, validation.events, { branch, testResults, testEventsFolder: folder, git }),
    };
  } catch (error) {
    if (error instanceof ConfigError) {
      return { status: "invalid", errors: error.problems.map((message) => ({ path: error.file, message })) };
    }
    return {
      status: "invalid",
      errors: [{ path: eventsRoot, message: error instanceof Error ? error.message : String(error) }],
    };
  }
}

export async function startReviewServer(options: ReviewServerOptions = {}): Promise<ReviewServer> {
  // Without an events folder, the configured one of the repository containing the current folder.
  const eventsRoot = path.resolve(options.eventsRoot ?? resolveWorkspace().productEvents);
  const testEventsDir = options.testEventsDir ? path.resolve(options.testEventsDir) : undefined;
  const host = options.host ?? DEFAULT_REVIEW_HOST;
  let vite: ViteDevServer | undefined;
  let receiver: NotificationReceiver | undefined;
  const streams = new Set<http.ServerResponse>();
  // What was read from each file, and Git's history, reused while unchanged.
  const caches = createProjectionCaches();

  // Re-projects once per burst of notifications: a notification that arrives
  // while a projection is being built causes exactly one more.
  let projecting: Promise<void> | undefined;
  let projectAgain = false;
  function pushProjection(): void {
    if (projecting) {
      projectAgain = true;
      return;
    }
    projecting = (async () => {
      do {
        projectAgain = false;
        const body = await loadProjection(eventsRoot, testEventsDir, { caches });
        for (const stream of streams) {
          sendStreamEvent(stream, body);
        }
      } while (projectAgain);
    })().finally(() => {
      projecting = undefined;
    });
  }

  const server = http.createServer((request, response) => {
    handleRequest(request, response).catch((error: unknown) => {
      if (!response.headersSent) {
        sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
      } else {
        response.end();
      }
    });
  });

  async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");

    if (pathname === PROJECTION_API_PATH) {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Method not allowed" });
        return;
      }

      const body = await loadProjection(eventsRoot, testEventsDir, { caches });
      sendJson(response, body.status === "ok" ? 200 : 422, body);
      return;
    }

    if (pathname === PROJECTION_STREAM_PATH) {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Method not allowed" });
        return;
      }

      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
      });
      // The page receives the current projection straight away, so nothing
      // appended between its first request and connecting here is missed. It
      // goes through pushProjection so it can never overtake a newer one.
      streams.add(response);
      const keepAlive = setInterval(() => response.write(": keep-alive\n\n"), KEEP_ALIVE_MS);
      request.on("close", () => {
        clearInterval(keepAlive);
        streams.delete(response);
      });
      pushProjection();
      return;
    }

    if (pathname.startsWith("/api/") || !vite) {
      sendJson(response, 404, { error: "Not found" });
      return;
    }

    vite.middlewares(request, response, () => sendJson(response, 404, { error: "Not found" }));
  }

  if (options.serveUi ?? true) {
    const { createServer } = await import("vite");
    vite = await createServer({
      configFile: path.join(uiRoot(), "vite.config.ts"),
      root: uiRoot(),
      appType: "spa",
      server: { middlewareMode: true, hmr: { server } },
    });
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? DEFAULT_REVIEW_PORT, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    await vite?.close();
    throw error;
  }

  if (options.liveUpdates ?? true) {
    try {
      receiver = await receiveNotifications(repositoryRootForEvents(eventsRoot), () => pushProjection());
    } catch (error) {
      // Live updates are a convenience; the page can still be refreshed by hand.
      console.warn(`Live updates are off: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const { port } = server.address() as AddressInfo;

  return {
    url: `http://${host}:${port}/`,
    port,
    notificationRole: () => receiver?.role() ?? "none",
    async close() {
      await receiver?.close();
      for (const stream of streams) {
        stream.end();
      }
      streams.clear();
      await projecting?.catch(() => undefined);
      await vite?.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        // Browsers and fetch keep connections alive; drop them so close() does not wait for them to time out.
        server.closeAllConnections();
      });
    },
  };
}

function sendStreamEvent(response: http.ServerResponse, body: ProjectionResponse): void {
  if (!response.writableEnded) {
    response.write(`event: ${PROJECTION_STREAM_EVENT}\ndata: ${JSON.stringify(body)}\n\n`);
  }
}

function sendJson(response: http.ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}
