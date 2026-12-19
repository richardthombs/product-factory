import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";
import { getCurrentBranchName } from "../../../product-tools/src/delta/gitEvents.js";
import { replayEvents } from "../../../product-tools/src/projection/replay.js";
import { createGitFacts } from "../../../product-tools/src/testResults/gitFacts.js";
import { projectTestResults } from "../../../product-tools/src/testResults/projectResults.js";
import { readTestEvents } from "../../../product-tools/src/testResults/reader.js";
import { resolveTestEventsDir } from "../../../product-tools/src/testResults/writer.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../../../product-tools/src/validation/validateEvents.js";
import type { ProjectionResponse } from "../contract/projectionViewModel.js";
import { buildProjectionViewModel } from "./buildProjectionViewModel.js";

export const DEFAULT_REVIEW_PORT = 5180;
export const DEFAULT_REVIEW_HOST = "127.0.0.1";
export const PROJECTION_API_PATH = "/api/projection";

const UI_ROOT = fileURLToPath(new URL("../..", import.meta.url));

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
};

export type ReviewServer = {
  url: string;
  port: number;
  close(): Promise<void>;
};

/**
 * Projects the event store in memory, straight from the event files. The
 * generated product-model/ folder is never read, so the result reflects events
 * that have not yet been rebuilt. Test results are read from test-events/ on
 * every call, so new runs appear on the next request.
 */
export async function loadProjection(eventsRoot: string, testEventsDir?: string): Promise<ProjectionResponse> {
  try {
    const validation = await validateEvents(eventsRoot);
    if (validation.errors.length > 0) {
      return {
        status: "invalid",
        errors: validation.errors.map(({ path: errorPath, message }) => ({ path: errorPath, message })),
      };
    }

    const state = replayEvents(validation.events);
    const branch = await getCurrentBranchName(eventsRoot).catch(() => null);
    const repoRoot = path.dirname(eventsRoot);
    const folder = testEventsDir ?? resolveTestEventsDir(repoRoot);
    const git = createGitFacts(repoRoot);
    const testResults = projectTestResults({
      read: await readTestEvents(folder),
      state,
      productEvents: validation.events,
      repoRoot,
      git,
    });
    return {
      status: "ok",
      projection: buildProjectionViewModel(state, validation.events, { branch, testResults, testEventsFolder: folder, git }),
    };
  } catch (error) {
    return {
      status: "invalid",
      errors: [{ path: eventsRoot, message: error instanceof Error ? error.message : String(error) }],
    };
  }
}

export async function startReviewServer(options: ReviewServerOptions = {}): Promise<ReviewServer> {
  const eventsRoot = path.resolve(options.eventsRoot ?? DEFAULT_EVENTS_ROOT);
  const testEventsDir = options.testEventsDir ? path.resolve(options.testEventsDir) : undefined;
  const host = options.host ?? DEFAULT_REVIEW_HOST;
  let vite: ViteDevServer | undefined;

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

      const body = await loadProjection(eventsRoot, testEventsDir);
      sendJson(response, body.status === "ok" ? 200 : 422, body);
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
      configFile: path.join(UI_ROOT, "vite.config.ts"),
      root: UI_ROOT,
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

  const { port } = server.address() as AddressInfo;

  return {
    url: `http://${host}:${port}/`,
    port,
    async close() {
      await vite?.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        // Browsers and fetch keep connections alive; drop them so close() does not wait for them to time out.
        server.closeAllConnections();
      });
    },
  };
}

function sendJson(response: http.ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}
