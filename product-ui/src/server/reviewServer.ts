// SPDX-License-Identifier: GPL-3.0-or-later
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";
import { resolveWorkspace } from "../../../product-tools/src/config/workspace.js";
import { repositoryRootForEvents } from "../../../product-tools/src/notifications/channel.js";
import { receiveNotifications, type NotificationReceiver } from "../../../product-tools/src/notifications/hub.js";
import type { ProjectionResponse } from "../contract/projectionViewModel.js";
import { createMcpEndpoint, MCP_PATH } from "./mcp/mcpEndpoint.js";
import { createChangeQueue } from "./mcp/changeTools.js";
import { createTodoApi, TODO_API_PATH } from "./todoApi.js";
import { createProjectionStore, type ProjectionStoreOptions } from "./projectionStore.js";

export const DEFAULT_REVIEW_PORT = 5180;
export const DEFAULT_REVIEW_HOST = "127.0.0.1";
export const PROJECTION_API_PATH = "/api/projection";
/** Server-sent events: the current projection on connection, then a new one after every notification. */
export const PROJECTION_STREAM_PATH = "/api/projection/stream";
export const PROJECTION_STREAM_EVENT = "projection";
const KEEP_ALIVE_MS = 20_000;

/** The product-ui folder. Worked out when needed, so importing this module never depends on how it was loaded. */
const uiRoot = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The review UI built when the package was built (dist/review-ui), when this
 * module is the compiled one beside it, as in the installed package. Running
 * from the sources, there is none, and the UI is served through Vite.
 */
export function builtUiFolder(): string | undefined {
  const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "review-ui");
  return existsSync(path.join(folder, "index.html")) ? folder : undefined;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

/**
 * Serves a file from the built UI. Paths without a file extension are pages of
 * the single-page app and get index.html; anything outside the folder, or not
 * found, is not served.
 */
async function serveBuiltUi(folder: string, pathname: string, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    sendJson(response, 405, { error: "Method not allowed" });
    return;
  }
  let relative: string;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: "Bad path" });
    return;
  }
  const candidate = path.resolve(folder, `.${relative}`);
  const file = path.extname(relative) === "" ? path.join(folder, "index.html") : candidate;
  if (file !== folder && !file.startsWith(`${folder}${path.sep}`)) {
    sendJson(response, 404, { error: "Not found" });
    return;
  }
  let content: Buffer;
  try {
    content = await readFile(file);
  } catch {
    sendJson(response, 404, { error: "Not found" });
    return;
  }
  response.writeHead(200, {
    "content-type": CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
    // Built assets have content hashes in their names; the page itself must always be fresh.
    "cache-control": file.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
  });
  response.end(request.method === "HEAD" ? undefined : content);
}

/** The port a review server was asked to use is taken by another program. */
export class PortInUseError extends Error {
  constructor(readonly port: number) {
    super(
      `Port ${port} is already in use by another program, so the review UI cannot be served on it. ` +
        `Stop that program, or choose another port with --port, for example --port ${port === 65535 ? port - 1 : port + 1}.`,
    );
    this.name = "PortInUseError";
  }
}

export type ReviewServerOptions = {
  /** Folder of product event files to project. Defaults to ./product-events. */
  eventsRoot?: string;
  /** Folder of test result files. Defaults to test-events at the checkout root, or PRODUCT_TEST_EVENTS_DIR. */
  testEventsDir?: string;
  /** Folder of the generated product model, which MCP change tools rebuild. Defaults to the configured one. */
  modelRoot?: string;
  host?: string;
  /** Port to listen on. Use 0 to pick a free port. */
  port?: number;
  /**
   * Serve the React UI: the built files when this is the compiled package, otherwise through
   * Vite, as when developing this repository. Disable for API-only use, for example in tests.
   */
  serveUi?: boolean;
  /** Receive event notifications and push new projections to open pages. Defaults to true. */
  liveUpdates?: boolean;
  /** Called when the shared projection is rebuilt, and with every event or test result file read, for example to show that nothing is read again. */
  projectionHooks?: Pick<ProjectionStoreOptions, "onBuild" | "onFileRead">;
};

export type ReviewServer = {
  url: string;
  /** Where the MCP server is: the UI's address followed by mcp. */
  mcpUrl: string;
  /** Whether MCP offers tools that change the product model, which it does only on a loopback address. */
  mcpChangesAllowed: boolean;
  port: number;
  /** How this server receives notifications: by running the repository's hub, by subscribing to another server's, or not at all. */
  notificationRole(): "hub" | "subscriber" | "none";
  close(): Promise<void>;
};

export { createProjectionCaches, loadProjection, type LoadProjectionOptions, type ProjectionCaches } from "./loadProjection.js";

export async function startReviewServer(options: ReviewServerOptions = {}): Promise<ReviewServer> {
  // Without an events folder, the configured one of the repository containing the current folder.
  const eventsRoot = path.resolve(options.eventsRoot ?? resolveWorkspace().productEvents);
  const testEventsDir = options.testEventsDir ? path.resolve(options.testEventsDir) : undefined;
  const host = options.host ?? DEFAULT_REVIEW_HOST;
  let vite: ViteDevServer | undefined;
  // The built UI when this is the compiled package; otherwise Vite serves the UI from the sources.
  const builtUi = (options.serveUi ?? true) ? builtUiFolder() : undefined;
  let receiver: NotificationReceiver | undefined;
  const streams = new Set<http.ServerResponse>();
  // One projection, kept in memory and shared by the UI and MCP; rebuilt only when something it was built from changes.
  // With live updates on, a commit, rebase, fetch or checkout pushes a new projection, as its branch delta depends on them.
  const store = createProjectionStore({
    eventsRoot,
    testEventsDir,
    onGitChange: (options.liveUpdates ?? true) ? () => pushProjection() : undefined,
    ...options.projectionHooks,
  });
  // One queue for every change, from MCP or the page, so that changes are made one at a time.
  const queue = createChangeQueue();
  const mcp = createMcpEndpoint({ store, host, eventsRoot, modelRoot: options.modelRoot ? path.resolve(options.modelRoot) : undefined, queue });
  const todoApi = createTodoApi({ root: repositoryRootForEvents(eventsRoot), host, queue, onChange: () => pushProjection() });
  /** The projection as the page receives it, saying whether it may change todos. */
  const forPage = (body: ProjectionResponse): ProjectionResponse =>
    body.status === "ok" ? { ...body, projection: { ...body.projection, todoChangesAllowed: todoApi.changesAllowed } } : body;

  // Re-projects once per burst of notifications: a notification that arrives
  // while a projection is being built causes exactly one more.
  let projecting: Promise<void> | undefined;
  let projectAgain = false;
  function pushProjection(): void {
    store.invalidate();
    if (projecting) {
      projectAgain = true;
      return;
    }
    projecting = (async () => {
      do {
        projectAgain = false;
        const body = (await store.current()).response;
        for (const stream of streams) {
          sendStreamEvent(stream, forPage(body));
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

    if (pathname === MCP_PATH) {
      await mcp.handle(request, response);
      return;
    }

    if (pathname === PROJECTION_API_PATH) {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Method not allowed" });
        return;
      }

      const body = (await store.current()).response;
      sendJson(response, body.status === "ok" ? 200 : 422, forPage(body));
      return;
    }

    if (pathname.startsWith(TODO_API_PATH)) {
      await todoApi.handle(request, response);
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

    if (pathname.startsWith("/api/") || (!vite && !builtUi)) {
      sendJson(response, 404, { error: "Not found" });
      return;
    }

    if (builtUi) {
      await serveBuiltUi(builtUi, pathname, request, response);
      return;
    }

    vite!.middlewares(request, response, () => sendJson(response, 404, { error: "Not found" }));
  }

  if ((options.serveUi ?? true) && !builtUi) {
    const { createServer } = await import("vite");
    vite = await createServer({
      configFile: path.join(uiRoot(), "vite.config.ts"),
      root: uiRoot(),
      appType: "spa",
      server: { middlewareMode: true, hmr: { server } },
    });
  }

  const requestedPort = options.port ?? DEFAULT_REVIEW_PORT;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(requestedPort, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    await vite?.close();
    throw (error as NodeJS.ErrnoException).code === "EADDRINUSE" ? new PortInUseError(requestedPort) : error;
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
  // An IPv6 address needs brackets in a URL.
  const urlHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;

  return {
    url: `http://${urlHost}:${port}/`,
    mcpUrl: `http://${urlHost}:${port}${MCP_PATH}`,
    mcpChangesAllowed: mcp.changesAllowed,
    port,
    notificationRole: () => receiver?.role() ?? "none",
    async close() {
      await receiver?.close();
      for (const stream of streams) {
        stream.end();
      }
      streams.clear();
      await projecting?.catch(() => undefined);
      await mcp.close();
      store.close();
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
