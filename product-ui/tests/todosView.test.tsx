// @vitest-environment jsdom
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { addTodo, moveTodo } from "../../product-tools/src/todos/todoCommands.js";
import type { ProjectionViewModel, TodoListView } from "../src/contract/projectionViewModel.js";
import { ProductModelView } from "../src/renderer/index.js";
import { buildTodoListView } from "../src/server/todoListView.js";
import { createProjectionFixture } from "./fixtures/projectionFixture.js";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  cleanup();
  for (const step of cleanups.splice(0).reverse()) {
    await step();
  }
});

async function tempRepository(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "todos-view-"));
  cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}

/** A todo list made by the todo commands, as the review server builds it. */
async function todoList(todos: Array<{ title: string; body?: string; status?: "done" | "dropped" }>): Promise<TodoListView> {
  const root = await tempRepository();
  const places = { root, todoEventsRoot: path.join(root, "todo-events"), todoListFile: path.join(root, "TODO.md") };
  for (const [index, todo] of todos.entries()) {
    const { todoId } = await addTodo({ ...places, title: todo.title, body: todo.body });
    if (todo.status) {
      await moveTodo(todo.status === "done" ? "TodoCompleted" : "TodoDropped", { ...places, todoId });
    }
    expect(todoId).toBe(`TODO-00${index + 1}`);
  }
  return buildTodoListView(places.todoEventsRoot);
}

function showTodos(todos: TodoListView) {
  const projection: ProjectionViewModel = { ...createProjectionFixture(), todos };
  render(<ProductModelView projection={projection} />);
  fireEvent.click(screen.getByRole("button", { name: /^Todos \(/ }));
  return screen.getByRole("region", { name: "Todos" });
}

describe("the Todos view", () => {
  it("shows the open todos, and the done and dropped todos in groups that start collapsed [TEST-526]", async () => {
    const todos = await todoList([{ title: "Still to do" }, { title: "Finished", status: "done" }, { title: "Not needed", status: "dropped" }, { title: "Also to do" }]);
    render(<ProductModelView projection={{ ...createProjectionFixture(), todos }} />);
    expect(screen.getByRole("button", { name: "Todos (2)" })).toBeTruthy();
    cleanup();

    const view = showTodos(todos);
    expect(within(view).getByRole("heading", { name: "Open (2)" })).toBeTruthy();
    const open = [...view.querySelectorAll(":scope > ul > li")].map((item) => item.getAttribute("data-todo-id"));
    expect(open).toEqual(["TODO-001", "TODO-004"]);

    const done = view.querySelector<HTMLDetailsElement>('details[data-todo-group="done"]')!;
    const dropped = view.querySelector<HTMLDetailsElement>('details[data-todo-group="dropped"]')!;
    expect(done.open).toBe(false);
    expect(dropped.open).toBe(false);
    expect(done.querySelector("summary")!.textContent).toBe("Done (1)");
    expect(dropped.querySelector("summary")!.textContent).toBe("Dropped (1)");
    expect(done.querySelector('[data-todo-id="TODO-002"]')).not.toBeNull();
    expect(dropped.querySelector('[data-todo-id="TODO-003"]')).not.toBeNull();
  });

  it("renders a todo's body as Markdown [TEST-527]", async () => {
    const todos = await todoList([{ title: "With Markdown", body: "# Why\n\n- first\n- second\n\nSee [the guide](https://example.com/guide).\n\n<script>alert(1)</script>" }]);
    const view = showTodos(todos);
    const item = view.querySelector('[data-todo-id="TODO-001"]')!;
    const body = item.querySelector(".pf-todo__body")!;
    expect(body.querySelector("h1")!.textContent).toBe("Why");
    expect([...body.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["first", "second"]);
    expect(body.querySelector("a")!.getAttribute("href")).toBe("https://example.com/guide");
    // Raw HTML is shown as text, never run.
    expect(body.querySelector("script")).toBeNull();
    expect(body.textContent).toContain("<script>alert(1)</script>");
  });
});
