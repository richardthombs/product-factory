import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateTodoEvents } from "../../product-tools/src/todos/validateTodoEvents.js";
import { runCli } from "../../product-tools/tests/helpers/cli.js";
import type { ProjectionResponse } from "../src/contract/projectionViewModel.js";
import { createChangeQueue } from "../src/server/mcp/changeTools.js";
import { startReviewServer, type ReviewServer } from "../src/server/reviewServer.js";
import { createTodoApi } from "../src/server/todoApi.js";
import { createMcpFixture, type McpFixture } from "./helpers/mcpFixture.js";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const step of cleanups.splice(0).reverse()) {
    await step();
  }
});

async function fixture(): Promise<McpFixture> {
  const created = await createMcpFixture();
  cleanups.push(() => created.remove());
  return created;
}

async function serve(store: McpFixture): Promise<ReviewServer> {
  const server = await startReviewServer({ eventsRoot: store.eventsRoot, testEventsDir: store.testEventsDir, port: 0, serveUi: false, liveUpdates: false });
  cleanups.push(() => server.close());
  return server;
}

async function todoEvents(store: McpFixture) {
  const { events, errors } = await validateTodoEvents(path.join(store.root, "todo-events"));
  expect(errors).toEqual([]);
  return events.map(({ event }) => event);
}

/** Sends a change as the review page does: a POST of JSON, from the page's own origin unless told otherwise. */
function post(server: ReviewServer, command: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(new URL(`/api/todos/${command}`, server.url), {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(server.url).origin, ...headers },
    body: JSON.stringify(body),
  });
}

describe("the review server's todo changes", () => {
  it("adds a todo with the same event add-todo writes, and the page shows it open [TEST-528]", async () => {
    const store = await fixture();
    const server = await serve(store);
    const occurredAt = "2026-06-02T09:00:00.000Z";

    const response = await post(server, "add-todo", { title: "From the page", body: "Some *detail*.", occurred_at: occurredAt });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ todo_id: "TODO-001" });

    const other = await fixture();
    const run = await runCli("product-tools/src/cli/add-todo.ts", ["--title", "From the page", "--body", "Some *detail*.", "--actor-type", "human", "--actor-id", "review-ui", "--occurred-at", occurredAt], other.root);
    expect(run.code, run.stderr).toBe(0);
    expect(await todoEvents(store)).toEqual(await todoEvents(other));

    const projection = (await (await fetch(new URL("/api/projection", server.url))).json()) as ProjectionResponse;
    expect(projection.status === "ok" && projection.projection.todoChangesAllowed).toBe(true);
    expect(projection.status === "ok" && projection.projection.todos).toMatchObject({ status: "ok", todos: [{ id: "TODO-001", title: "From the page", status: "open" }] });
  });

  it("refuses a change the command would refuse, such as an empty title, with its reason, writing no event [TEST-530]", async () => {
    const store = await fixture();
    const server = await serve(store);
    expect((await post(server, "add-todo", { title: "Keep me" })).status).toBe(200);

    const response = await post(server, "change-todo", { todo: "TODO-001", title: "" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "A todo needs a title; the title given is empty." });
    expect(await todoEvents(store)).toHaveLength(1);
  });

  it("refuses a change from another site or naming another host, writing no event [TEST-531]", async () => {
    const store = await fixture();
    const server = await serve(store);

    expect((await post(server, "add-todo", { title: "From elsewhere" }, { origin: "http://evil.example" })).status).toBe(403);
    // A form another site could post without asking first.
    const form = await fetch(new URL("/api/todos/add-todo", server.url), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "title=Sneaky" });
    expect(form.status).toBe(415);
    // A request whose Host header names another host, as DNS rebinding would send.
    const api = createTodoApi({ root: store.root, host: "127.0.0.1", queue: createChangeQueue(), onChange: () => undefined });
    const rebound = await api.fetch(new Request("http://evil.example/api/todos/add-todo", { method: "POST", headers: { host: "evil.example", "content-type": "application/json" }, body: JSON.stringify({ title: "Rebound" }) }));
    expect(rebound.status).toBe(403);

    expect(await todoEvents(store)).toEqual([]);
  });

  it("refuses every todo change when the review server is not on a loopback address [TEST-532]", async () => {
    const store = await fixture();
    // Configured as a server listening on 192.0.2.10 would be; requests are given to the API directly.
    const api = createTodoApi({ root: store.root, host: "192.0.2.10", queue: createChangeQueue(), onChange: () => undefined });
    expect(api.changesAllowed).toBe(false);
    const response = await api.fetch(
      new Request("http://192.0.2.10/api/todos/add-todo", { method: "POST", headers: { host: "192.0.2.10", origin: "http://192.0.2.10", "content-type": "application/json" }, body: JSON.stringify({ title: "Remote" }) }),
    );
    expect(response.status).toBe(403);
    expect(await todoEvents(store)).toEqual([]);
  });
});
