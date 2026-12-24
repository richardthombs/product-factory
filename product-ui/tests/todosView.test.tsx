// @vitest-environment jsdom
import { mkdtemp, readFile, rm } from "node:fs/promises";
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

/** The ids of the todos listed in a group of the tree; empty when the group is collapsed. */
function idsInGroup(view: HTMLElement, group: string): string[] {
  return [...view.querySelectorAll(`[data-todo-group="${group}"] [data-todo-id]`)].map((item) => item.getAttribute("data-todo-id") ?? "");
}

function selectTodo(view: HTMLElement, id: string) {
  fireEvent.click(view.querySelector(`nav [data-todo-id="${id}"] .pf-tree__label`)!);
  return within(view).getByRole("region", { name: "Todo details" });
}

const MIXED = [{ title: "Still to do", body: "Some **detail**." }, { title: "Finished", status: "done" as const }, { title: "Not needed", status: "dropped" as const }, { title: "Also to do" }];

describe("the Todos view", () => {
  it("shows the open todos, and the done and dropped todos in groups that start collapsed [TEST-526]", async () => {
    const todos = await todoList(MIXED);
    render(<ProductModelView projection={{ ...createProjectionFixture(), todos }} />);
    expect(screen.getByRole("button", { name: "Todos (2)" })).toBeTruthy();
    cleanup();

    const view = showTodos(todos);
    expect(idsInGroup(view, "open")).toEqual(["TODO-001", "TODO-004"]);
    expect(idsInGroup(view, "done")).toEqual([]);
    expect(idsInGroup(view, "dropped")).toEqual([]);
    expect(within(view).getByRole("button", { name: "Expand Done" }).getAttribute("aria-expanded")).toBe("false");
    expect(within(view).getByRole("button", { name: "Expand Dropped" }).getAttribute("aria-expanded")).toBe("false");
    expect(view.querySelector('[data-todo-group="done"] .pf-tree__summary')!.textContent).toBe("Done (1)");
    expect(view.querySelector('[data-todo-group="dropped"] .pf-tree__summary')!.textContent).toBe("Dropped (1)");
  });

  it("renders a todo's body as Markdown [TEST-527]", async () => {
    const todos = await todoList([{ title: "With Markdown", body: "# Why\n\n- first\n- second\n\nSee [the guide](https://example.com/guide).\n\n<script>alert(1)</script>" }]);
    const details = selectTodo(showTodos(todos), "TODO-001");
    const body = details.querySelector(".pf-todo__body")!;
    expect(body.querySelector("h1")!.textContent).toBe("Why");
    expect([...body.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["first", "second"]);
    expect(body.querySelector("a")!.getAttribute("href")).toBe("https://example.com/guide");
    // Raw HTML is shown as text, never run.
    expect(body.querySelector("script")).toBeNull();
    expect(body.textContent).toContain("<script>alert(1)</script>");
  });

  it("lists todos by id and title in Open, Done and Dropped groups, Open expanded, and shows the selected one on the right [TEST-535]", async () => {
    const view = showTodos(await todoList(MIXED));
    const groups = [...view.querySelectorAll("nav [data-todo-group]")].map((group) => group.getAttribute("data-todo-group"));
    expect(groups).toEqual(["open", "done", "dropped"]);
    expect(within(view).getByRole("button", { name: "Collapse Open" }).getAttribute("aria-expanded")).toBe("true");
    const first = view.querySelector('nav [data-todo-id="TODO-001"]')!;
    expect(first.querySelector(".pf-tree__id")!.textContent).toBe("TODO-001");
    expect(first.querySelector(".pf-tree__summary")!.textContent).toBe("Still to do");
    expect(within(view).getByRole("region", { name: "Todo details" }).textContent).toBe("Choose a todo to see it.");

    let details = selectTodo(view, "TODO-001");
    expect(within(details).getByRole("heading", { level: 2 }).textContent).toBe("TODO-001 Still to do");
    expect(details.querySelector(".pf-todo__body strong")!.textContent).toBe("detail");

    fireEvent.click(within(view).getByRole("button", { name: "Expand Done" }));
    expect(idsInGroup(view, "done")).toEqual(["TODO-002"]);
    details = selectTodo(view, "TODO-002");
    expect(within(details).getByRole("heading", { level: 2 }).textContent).toBe("TODO-002 Finished");
    fireEvent.click(within(view).getByRole("button", { name: "Collapse Open" }));
    expect(idsInGroup(view, "open")).toEqual([]);
  });

  it("puts a selected todo's actions on its title's line, aligned on the text baseline [TEST-536]", async () => {
    const projection: ProjectionViewModel = { ...createProjectionFixture(), todos: await todoList(MIXED), todoChangesAllowed: true };
    render(<ProductModelView projection={projection} onTodoAction={async () => ({})} />);
    fireEvent.click(screen.getByRole("button", { name: /^Todos \(/ }));
    const details = selectTodo(screen.getByRole("region", { name: "Todos" }), "TODO-001");
    const title = within(details).getByRole("heading", { level: 2 });
    const actions = within(details).getByRole("group", { name: "Actions for TODO-001" });
    const row = title.parentElement!;
    expect(row.className).toBe("pf-todo__header");
    expect(actions.parentElement).toBe(row);

    const styles = await readFile(path.join(import.meta.dirname, "..", "src", "client", "styles.css"), "utf8");
    const rule = /\.pf-todo__header \{([^}]*)\}/.exec(styles)![1];
    expect(rule).toMatch(/display: flex;/);
    expect(rule).toMatch(/align-items: baseline;/);
  });
});
