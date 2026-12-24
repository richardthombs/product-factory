// SPDX-License-Identifier: GPL-3.0-or-later
import type http from "node:http";
import { hostHeaderValidationResponse, localhostAllowedHostnames, originValidationResponse } from "@modelcontextprotocol/server";
import { TODO_CHANGE_COMMANDS } from "../../../product-tools/src/cli/todoCommands.js";
import { TODO_COMMANDS, type TodoCommandName } from "../contract/projectionViewModel.js";
import { isLoopbackHost } from "./mcp/mcpEndpoint.js";
import { parsedArgsOf, snakeCase } from "./mcp/changeTools.js";

/** Where the review page sends todo changes: this followed by the command, such as /api/todos/add-todo. */
export const TODO_API_PATH = "/api/todos/";

/** Who the review page's changes are recorded as made by. */
export const REVIEW_UI_ACTOR = { type: "human", id: "review-ui" } as const;

export type TodoApiOptions = {
  /** The repository whose todos to change. */
  root: string;
  /** The address the review server listens on. */
  host: string;
  /** Runs changes one at a time, shared with MCP's change tools. */
  queue: <T>(work: () => Promise<T>) => Promise<T>;
  /** Called after a change, to push the new projection to open pages. */
  onChange: () => void;
};

export type TodoApi = {
  /** True when the page may change todos, which needs a loopback address. */
  changesAllowed: boolean;
  /** Answers one request given as a web-standard Request. */
  fetch(request: Request): Promise<Response>;
  /** Answers one request received by node:http. */
  handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void>;
};

/**
 * Lets the review page add and change todos. Each request runs a todo command's
 * own code, so it writes the same event with the same checks and refusals. A
 * request is accepted only when the server is on a loopback address, its Host
 * header, and its Origin header if it has one, name a loopback address or the
 * server's own, and it is a POST of JSON, which a browser will not send from
 * another site without asking the server first.
 */
export function createTodoApi(options: TodoApiOptions): TodoApi {
  const changesAllowed = isLoopbackHost(options.host);
  const listening = options.host.includes(":") && !options.host.startsWith("[") ? `[${options.host}]` : options.host;
  const allowedHostnames = [...new Set([...localhostAllowedHostnames(), listening.toLowerCase()])];
  const commands = new Map(TODO_CHANGE_COMMANDS.map((spec) => [spec.name, spec]));

  async function answer(request: Request): Promise<Response> {
    if (!changesAllowed) {
      return Response.json({ error: "Todos can be changed only when the review server is on a loopback address, such as 127.0.0.1." }, { status: 403 });
    }
    const rejected = hostHeaderValidationResponse(request, allowedHostnames) ?? originValidationResponse(request, allowedHostnames);
    if (rejected) {
      return rejected;
    }
    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405, headers: { allow: "POST" } });
    }
    const name = new URL(request.url).pathname.slice(TODO_API_PATH.length);
    const spec = (TODO_COMMANDS as readonly string[]).includes(name) ? commands.get(name as TodoCommandName) : undefined;
    if (!spec) {
      return Response.json({ error: `There is no todo command ${name}.` }, { status: 404 });
    }
    if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
      return Response.json({ error: "Send the change as JSON." }, { status: 415 });
    }
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      return Response.json({ error: "The change is not valid JSON." }, { status: 400 });
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return Response.json({ error: "Send the change as a JSON object." }, { status: 400 });
    }
    try {
      const result = await options.queue(() =>
        spec.execute(parsedArgsOf(spec, input as Record<string, unknown>, { "repository-root": options.root, "actor-type": REVIEW_UI_ACTOR.type, "actor-id": REVIEW_UI_ACTOR.id })),
      );
      options.onChange();
      return Response.json(snakeCase(result));
    } catch (error) {
      // A refusal by the command, reported in its own words.
      return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
    }
  }

  return {
    changesAllowed,
    fetch: answer,
    async handle(request, response) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(chunk as Buffer);
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
          headers.append(name, item);
        }
      }
      const url = new URL(request.url ?? TODO_API_PATH, `http://${request.headers.host ?? "localhost"}`);
      const hasBody = request.method !== "GET" && request.method !== "HEAD";
      const web = await answer(new Request(url, { method: request.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
      response.writeHead(web.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(Buffer.from(await web.arrayBuffer()));
    },
  };
}
