// SPDX-License-Identifier: GPL-3.0-or-later
import type http from "node:http";
import { Readable } from "node:stream";
import { createMcpHandler, hostHeaderValidationResponse, localhostAllowedHostnames, McpServer, originValidationResponse } from "@modelcontextprotocol/server";
import { workspaceAt } from "../../../../product-tools/src/config/workspace.js";
import { repositoryRootForEvents } from "../../../../product-tools/src/notifications/channel.js";
import { packageInfo } from "../../../../product-tools/src/util/packageInfo.js";
import type { ProjectionStore } from "../projectionStore.js";
import { registerQueryTools } from "./queryTools.js";
import { registerSearchTool } from "./searchTool.js";
import { createChangeQueue, registerChangeTools } from "./changeTools.js";
import { registerTodoTools } from "./todoTools.js";
import { TODO_CHANGE_COMMANDS } from "../../../../product-tools/src/cli/todoCommands.js";

/** Where the review server serves MCP. */
export const MCP_PATH = "/mcp";

/** localhost, any 127.x.x.x address, or ::1. Anything else, including 0.0.0.0 and ::, can be reached from other machines. */
export function isLoopbackHost(host: string): boolean {
  const name = host.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  return name === "localhost" || name === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name);
}

export type McpEndpointOptions = {
  store: ProjectionStore;
  /** The product events folder that change tools write to. */
  eventsRoot: string;
  /** The product model folder that change tools rebuild. Defaults to the configured one, worked out when a change is made. */
  modelRoot?: string;
  /** The address the review server listens on. */
  host: string;
  /** Runs changes one at a time; the review server shares one with its own todo changes. Defaults to a queue of its own. */
  queue?: <T>(work: () => Promise<T>) => Promise<T>;
};

export type McpEndpoint = {
  /** True when tools that change the product model are offered, which needs a loopback address. */
  changesAllowed: boolean;
  /** Answers one request given as a web-standard Request. */
  fetch(request: Request): Promise<Response>;
  /** Answers one request received by node:http. */
  handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void>;
  close(): Promise<void>;
};

/**
 * A stateless MCP server using Streamable HTTP: every POST is handled by a new
 * server instance, and no session is kept. Requests are accepted only when
 * their Host header, and their Origin header if they have one, name a loopback
 * address or the address the review server listens on. That stops a web page
 * reaching the server through DNS rebinding.
 */
export function createMcpEndpoint(options: McpEndpointOptions): McpEndpoint {
  const changesAllowed = isLoopbackHost(options.host);
  const listening = options.host.includes(":") && !options.host.startsWith("[") ? `[${options.host}]` : options.host;
  const allowedHostnames = [...new Set([...localhostAllowedHostnames(), listening.toLowerCase()])];
  const version = packageInfo().version;
  // One queue for every request, so that changes are made one at a time.
  const queue = options.queue ?? createChangeQueue();
  const root = repositoryRootForEvents(options.eventsRoot);
  const folders = () => ({
    eventsRoot: options.eventsRoot,
    modelRoot: options.modelRoot ?? workspaceAt(repositoryRootForEvents(options.eventsRoot)).productModel,
  });
  const handler = createMcpHandler(
    () => {
      const server = new McpServer({ name: "product-factory", version });
      registerQueryTools(server, options.store);
      registerSearchTool(server, options.store);
      if (changesAllowed) {
        registerChangeTools(server, { store: options.store, folders, queue });
      }
      registerTodoTools(server, {
        root,
        todoEventsRoot: () => workspaceAt(root).todoEvents,
        commands: changesAllowed ? TODO_CHANGE_COMMANDS : [],
        queue,
        onChange: () => options.store.invalidate(),
      });
      return server;
    },
    // The default response mode: JSON or a short event stream, as the client accepts. Choosing JSON only prints a warning.
    {},
  );

  async function answer(request: Request): Promise<Response> {
    const rejected = hostHeaderValidationResponse(request, allowedHostnames) ?? originValidationResponse(request, allowedHostnames);
    if (rejected) {
      return rejected;
    }
    // Stateless: there is no stream of server messages to GET, and no session to DELETE.
    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405, headers: { allow: "POST" } });
    }
    return handler.fetch(request);
  }

  return {
    changesAllowed,
    fetch: answer,
    async handle(request, response) {
      let webRequest: Request;
      try {
        webRequest = toWebRequest(request);
      } catch {
        response.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("Bad request");
        return;
      }
      await sendWebResponse(response, await answer(webRequest));
    },
    close: () => handler.close(),
  };
}

function toWebRequest(request: http.IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      headers.append(name, item);
    }
  }
  const url = new URL(request.url ?? MCP_PATH, `http://${request.headers.host ?? "localhost"}`);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return new Request(url, {
    method: request.method,
    headers,
    body: hasBody ? (Readable.toWeb(request) as ReadableStream<Uint8Array>) : undefined,
    // Needed by fetch's Request for a streamed body.
    duplex: hasBody ? "half" : undefined,
  } as RequestInit);
}

async function sendWebResponse(response: http.ServerResponse, web: Response): Promise<void> {
  const headers: Record<string, string> = {};
  web.headers.forEach((value, name) => {
    headers[name] = value;
  });
  response.writeHead(web.status, headers);
  if (web.body) {
    for await (const chunk of web.body as unknown as AsyncIterable<Uint8Array>) {
      response.write(chunk);
    }
  }
  response.end();
}
