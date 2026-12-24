import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TODO_CHANGE_COMMANDS } from "../../product-tools/src/cli/todoCommands.js";
import { validateTodoEvents } from "../../product-tools/src/todos/validateTodoEvents.js";
import { runCli } from "../../product-tools/tests/helpers/cli.js";
import { createMcpEndpoint } from "../src/server/mcp/mcpEndpoint.js";
import { createProjectionStore } from "../src/server/projectionStore.js";
import { startReviewServer, type ReviewServer } from "../src/server/reviewServer.js";
import { callTool, connectClient, createMcpFixture, toolError, type McpFixture } from "./helpers/mcpFixture.js";

const SLOW = 240_000;
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function fixture(): Promise<McpFixture> {
  const created = await createMcpFixture();
  cleanups.push(() => created.remove());
  return created;
}

async function serve(store: McpFixture): Promise<ReviewServer> {
  const server = await startReviewServer({ eventsRoot: store.eventsRoot, testEventsDir: store.testEventsDir, modelRoot: store.modelRoot, port: 0, serveUi: false, liveUpdates: false });
  cleanups.push(() => server.close());
  return server;
}

async function client(server: ReviewServer) {
  const connected = await connectClient(server.mcpUrl);
  cleanups.push(() => connected.close());
  return connected;
}

async function todoEvents(store: McpFixture) {
  const { events, errors } = await validateTodoEvents(path.join(store.root, "todo-events"));
  expect(errors).toEqual([]);
  return events.map(({ event }) => event);
}

type Listed = { status: string; todos: Array<{ id: string; title: string; status: string; body?: string }> };

describe("MCP todo tools", () => {
  it(
    "add the same todo event as add-todo, and change todos as their commands do [TEST-522]",
    async () => {
      const store = await fixture();
      const mcp = await client(await serve(store));
      const occurredAt = "2026-06-02T09:00:00.000Z";

      const added = await callTool(mcp, "add_todo", { title: "Through MCP", body: "With a *body*.", actor_id: "an-agent", occurred_at: occurredAt });
      expect(added).toMatchObject({ todo_id: "TODO-001" });

      // The same change made by the command, in another store.
      const other = await fixture();
      const run = await runCli("product-tools/src/cli/add-todo.ts", ["--title", "Through MCP", "--body", "With a *body*.", "--actor-id", "an-agent", "--occurred-at", occurredAt], other.root);
      expect(run.code, run.stderr).toBe(0);
      expect(await todoEvents(store)).toEqual(await todoEvents(other));

      await callTool(mcp, "change_todo", { todo: "TODO-001", title: "Renamed", no_body: true });
      await callTool(mcp, "complete_todo", { todo: "TODO-001" });
      await callTool(mcp, "reopen_todo", { todo: "TODO-001" });
      await callTool(mcp, "drop_todo", { todo: "TODO-001" });
      await callTool(mcp, "recover_todo", { todo: "TODO-001" });
      const events = await todoEvents(store);
      expect(events.map((event) => event.type)).toEqual(["TodoAdded", "TodoChanged", "TodoCompleted", "TodoReopened", "TodoDropped", "TodoRecovered"]);
      expect(events.every((event) => event.actor.type === "agent")).toBe(true);
      expect(events[1].payload).toEqual({ todo_id: "TODO-001", title: "Renamed", body: null });

      const listed = await callTool<Listed>(mcp, "list_todos", {});
      expect(listed.todos).toEqual([expect.objectContaining({ id: "TODO-001", title: "Renamed", status: "open" })]);
      expect(listed.todos[0]).not.toHaveProperty("body");
    },
    SLOW,
  );

  it("refuse what the command would refuse, with its reason, writing no event [TEST-523]", async () => {
    const store = await fixture();
    const mcp = await client(await serve(store));
    await callTool(mcp, "add_todo", { title: "Done already" });
    await callTool(mcp, "complete_todo", { todo: "TODO-001" });

    expect(await toolError(mcp, "complete_todo", { todo: "TODO-001" })).toContain("Cannot complete TODO-001: it is done, and only an open todo can be completed.");
    expect(await toolError(mcp, "add_todo", { title: "  " })).toContain("A todo needs a title");
    expect(await toolError(mcp, "change_todo", { todo: "TODO-001", title: "Done already" })).toContain("Nothing would change");
    expect(await toolError(mcp, "drop_todo", { todo: "TODO-009" })).toContain("There is no todo TODO-009.");
    expect(await todoEvents(store)).toHaveLength(2);
  });

  it("offer list_todos but none of the todo change tools on an address other than loopback [TEST-524]", async () => {
    const store = await fixture();
    const projection = createProjectionStore({ eventsRoot: store.eventsRoot, testEventsDir: store.testEventsDir, watch: false });
    const endpoint = createMcpEndpoint({ store: projection, host: "192.0.2.10", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });
    cleanups.push(async () => {
      await endpoint.close();
      projection.close();
    });
    const remote = await connectClient({ url: "http://192.0.2.10/mcp", fetch: endpoint.fetch });
    cleanups.push(() => remote.close());

    const names = (await remote.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain("list_todos");
    for (const spec of TODO_CHANGE_COMMANDS) {
      expect(names).not.toContain(spec.name.replaceAll("-", "_"));
    }
    const refusal = await remote.callTool({ name: "add_todo", arguments: { title: "Added remotely" } }).then(
      (result) => (result.isError ? JSON.stringify(result.content) : "not refused"),
      (error: unknown) => String(error),
    );
    expect(refusal).not.toBe("not refused");
    expect(await todoEvents(store)).toEqual([]);

    // A loopback server offers every todo change tool.
    const server = await serve(store);
    const local = (await (await client(server)).listTools()).tools.map((tool) => tool.name);
    expect(local).toEqual(expect.arrayContaining(["list_todos", ...TODO_CHANGE_COMMANDS.map((spec) => spec.name.replaceAll("-", "_"))]));
  });

  it("list the open todos by default, or those with the status given [TEST-525]", async () => {
    const store = await fixture();
    const mcp = await client(await serve(store));
    await callTool(mcp, "add_todo", { title: "Open" });
    await callTool(mcp, "add_todo", { title: "Done" });
    await callTool(mcp, "add_todo", { title: "Dropped", body: "Not needed." });
    await callTool(mcp, "complete_todo", { todo: "TODO-002" });
    await callTool(mcp, "drop_todo", { todo: "TODO-003" });

    const ids = async (args: Record<string, unknown>) => (await callTool<Listed>(mcp, "list_todos", args)).todos.map((todo) => `${todo.id} ${todo.status}`);
    expect(await ids({})).toEqual(["TODO-001 open"]);
    expect(await ids({ status: "open" })).toEqual(["TODO-001 open"]);
    expect(await ids({ status: "done" })).toEqual(["TODO-002 done"]);
    expect(await ids({ status: "dropped" })).toEqual(["TODO-003 dropped"]);
    expect((await callTool<Listed>(mcp, "list_todos", { status: "dropped" })).todos[0]).toMatchObject({ title: "Dropped", body: "Not needed." });
  });
});
