import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../product-tools/tests/helpers/cli.js";
import { startReviewServer } from "../src/server/reviewServer.js";
import { createMcpFixture } from "./helpers/mcpFixture.js";
import { openStream } from "./helpers/projectionStream.js";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const step of cleanups.splice(0).reverse()) {
    await step();
  }
});

describe("the Todos view's live updates", () => {
  it("shows a todo added on the command line without reloading [TEST-533]", async () => {
    const store = await createMcpFixture();
    cleanups.push(() => store.remove());
    const server = await startReviewServer({ eventsRoot: store.eventsRoot, testEventsDir: store.testEventsDir, port: 0, serveUi: false });
    cleanups.push(() => server.close());
    const stream = await openStream(server, (step) => cleanups.push(step));
    await stream.next((response) => response.status === "ok" && response.projection.todos?.status === "ok");

    const addedAt = Date.now();
    // The folder is given, as the other live-update tests give theirs: on macOS the temporary folder is reached
    // through a link, so the command's own current folder would name the repository differently from the server.
    const run = await runCli("product-tools/src/cli/add-todo.ts", ["--title", "Pushed to the page", "--repository-root", store.root], store.root);
    expect(run.code, run.stderr).toBe(0);
    const pushed = await stream.next(
      (response) => response.status === "ok" && response.projection.todos?.status === "ok" && response.projection.todos.todos.some((todo) => todo.title === "Pushed to the page"),
      5000,
    );
    expect(Date.now() - addedAt).toBeLessThan(5000);
    expect(pushed.status === "ok" && pushed.projection.todos).toMatchObject({ status: "ok", todos: [{ id: "TODO-001", status: "open" }] });
  }, 60_000);
});
