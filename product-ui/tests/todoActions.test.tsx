// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectionViewModel, TodoStatusView, TodoView } from "../src/contract/projectionViewModel.js";
import { ProductModelView, type TodoAction } from "../src/renderer/index.js";
import { createProjectionFixture } from "./fixtures/projectionFixture.js";

afterEach(() => {
  cleanup();
});

function todo(id: string, title: string, status: TodoStatusView, body?: string): TodoView {
  return { id, title, status, ...(body ? { body, bodyHtml: `<p>${body}</p>` } : {}), addedAt: "2026-07-01T10:00:00.000Z", changedAt: "2026-07-01T10:00:00.000Z" };
}

const TODOS = [todo("TODO-001", "Open one", "open", "Some detail."), todo("TODO-002", "Finished", "done"), todo("TODO-003", "Not needed", "dropped")];

function projectionWith(todos: TodoView[], allowed = true): ProjectionViewModel {
  return { ...createProjectionFixture(), todos: { status: "ok", todos }, todoChangesAllowed: allowed };
}

function showTodos(onTodoAction: TodoAction, options: { allowed?: boolean } = {}) {
  const rendered = render(<ProductModelView projection={projectionWith(TODOS, options.allowed)} onTodoAction={onTodoAction} />);
  fireEvent.click(screen.getByRole("button", { name: /^Todos \(/ }));
  return { view: screen.getByRole("region", { name: "Todos" }), rendered };
}

function select(view: HTMLElement, id: string): HTMLElement {
  for (const group of ["Done", "Dropped"]) {
    const expand = within(view).queryByRole("button", { name: `Expand ${group}` });
    if (expand) fireEvent.click(expand);
  }
  fireEvent.click(view.querySelector(`nav [data-todo-id="${id}"] .pf-tree__label`)!);
  return within(view).getByRole("region", { name: "Todo details" });
}

function actionsOf(details: HTMLElement, id: string): string[] {
  return within(within(details).getByRole("group", { name: `Actions for ${id}` }))
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

describe("managing todos in the Todos view", () => {
  it("adds a todo with a title and a body through the add-todo command [TEST-528]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockResolvedValue({ todo_id: "TODO-004" });
    const { view } = showTodos(onTodoAction);
    fireEvent.click(within(view).getByRole("button", { name: "Add todo" }));
    const form = within(view).getByRole("form", { name: "New todo" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "Write the guide" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Body" }), { target: { value: "With **detail**." } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Add todo" }));
    });

    expect(onTodoAction).toHaveBeenCalledWith("add-todo", { title: "Write the guide", body: "With **detail**." });
    expect(within(view).queryByRole("form")).toBeNull();
  });

  it("offers change, complete and drop for an open todo, change and reopen for a done one, and change and recover for a dropped one [TEST-529]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockResolvedValue({});
    const { view } = showTodos(onTodoAction);
    expect(actionsOf(select(view, "TODO-001"), "TODO-001")).toEqual(["Change", "Complete", "Drop"]);
    expect(actionsOf(select(view, "TODO-002"), "TODO-002")).toEqual(["Change", "Reopen"]);
    expect(actionsOf(select(view, "TODO-003"), "TODO-003")).toEqual(["Change", "Recover"]);

    const details = select(view, "TODO-002");
    await act(async () => {
      fireEvent.click(within(details).getByRole("button", { name: "Reopen" }));
    });
    expect(onTodoAction).toHaveBeenCalledWith("reopen-todo", { todo: "TODO-002" });
  });

  it("shows the command's reason when a change is refused, such as an empty title [TEST-530]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockRejectedValue(new Error("A todo needs a title; the title given is empty."));
    const { view } = showTodos(onTodoAction);
    fireEvent.click(within(select(view, "TODO-001")).getByRole("button", { name: "Change" }));
    const form = within(view).getByRole("form", { name: "Change TODO-001" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "" } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });

    expect(onTodoAction).toHaveBeenCalledWith("change-todo", { todo: "TODO-001", title: "", body: "Some detail." });
    expect(within(view).getByRole("alert").textContent).toBe("A todo needs a title; the title given is empty.");
    // Still editing, so the title can be put right.
    expect(within(view).getByRole("form", { name: "Change TODO-001" })).toBeTruthy();
  });

  it("shows no actions when the review server does not allow todo changes [TEST-532]", () => {
    const onTodoAction = vi.fn<TodoAction>();
    const { view } = showTodos(onTodoAction, { allowed: false });
    expect(within(view).queryByRole("button", { name: "Add todo" })).toBeNull();
    const details = select(view, "TODO-001");
    expect(within(details).queryAllByRole("button")).toEqual([]);
    expect(within(details).queryByRole("group")).toBeNull();
    expect(within(details).getByRole("heading", { level: 2 }).textContent).toBe("TODO-001 Open one");
  });

  it("opens an empty editor on the right from Add todo on the left, and shows the new todo once saved [TEST-537]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockResolvedValue({ todo_id: "TODO-004" });
    const { view, rendered } = showTodos(onTodoAction);
    const add = within(view.querySelector("nav")!).getByRole("button", { name: "Add todo" });
    fireEvent.click(add);
    const details = within(view).getByRole("region", { name: "Todo details" });
    const form = within(details).getByRole("form", { name: "New todo" });
    expect((within(form).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("");
    expect((within(form).getByRole("textbox", { name: "Body" }) as HTMLTextAreaElement).value).toBe("");

    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "Brand new" } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Add todo" }));
    });
    expect(onTodoAction).toHaveBeenCalledWith("add-todo", { title: "Brand new" });

    // The server pushes the projection with the new todo, which is then shown.
    rendered.rerender(<ProductModelView projection={projectionWith([...TODOS, todo("TODO-004", "Brand new", "open")])} onTodoAction={onTodoAction} />);
    const shown = within(screen.getByRole("region", { name: "Todo details" }));
    expect(shown.getByRole("heading", { level: 2 }).textContent).toBe("TODO-004 Brand new");
    expect(view.querySelector('nav [data-todo-id="TODO-004"] .pf-tree__label')!.getAttribute("aria-current")).toBe("true");
  });

  it("opens the editor on the right with a todo's title and body from Change, and saves the change [TEST-538]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockResolvedValue({ todo_id: "TODO-001" });
    const { view } = showTodos(onTodoAction);
    fireEvent.click(within(select(view, "TODO-001")).getByRole("button", { name: "Change" }));
    const details = within(view).getByRole("region", { name: "Todo details" });
    const form = within(details).getByRole("form", { name: "Change TODO-001" });
    expect((within(form).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Open one");
    expect((within(form).getByRole("textbox", { name: "Body" }) as HTMLTextAreaElement).value).toBe("Some detail.");

    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "Open one, renamed" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Body" }), { target: { value: "" } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(onTodoAction).toHaveBeenCalledWith("change-todo", { todo: "TODO-001", title: "Open one, renamed", no_body: true });
    expect(within(view).queryByRole("form")).toBeNull();
  });
});
