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

function showTodos(onTodoAction: TodoAction, options: { allowed?: boolean } = {}) {
  const projection: ProjectionViewModel = { ...createProjectionFixture(), todos: { status: "ok", todos: TODOS }, todoChangesAllowed: options.allowed ?? true };
  render(<ProductModelView projection={projection} onTodoAction={onTodoAction} />);
  fireEvent.click(screen.getByRole("button", { name: /^Todos \(/ }));
  return screen.getByRole("region", { name: "Todos" });
}

function actionsOf(view: HTMLElement, id: string): string[] {
  return within(within(view).getByRole("group", { name: `Actions for ${id}` }))
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

describe("managing todos in the Todos view", () => {
  it("adds a todo with a title and a body through the add-todo command [TEST-528]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockResolvedValue({ todo_id: "TODO-004" });
    const view = showTodos(onTodoAction);
    const form = within(view).getByRole("form", { name: "Add a todo" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "Write the guide" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Body" }), { target: { value: "With **detail**." } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Add todo" }));
    });

    expect(onTodoAction).toHaveBeenCalledWith("add-todo", { title: "Write the guide", body: "With **detail**." });
    expect((within(form).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("");
  });

  it("offers change, complete and drop for an open todo, change and reopen for a done one, and change and recover for a dropped one [TEST-529]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockResolvedValue({});
    const view = showTodos(onTodoAction);
    expect(actionsOf(view, "TODO-001")).toEqual(["Change", "Complete", "Drop"]);
    expect(actionsOf(view, "TODO-002")).toEqual(["Change", "Reopen"]);
    expect(actionsOf(view, "TODO-003")).toEqual(["Change", "Recover"]);

    await act(async () => {
      fireEvent.click(within(within(view).getByRole("group", { name: "Actions for TODO-002" })).getByRole("button", { name: "Reopen" }));
    });
    expect(onTodoAction).toHaveBeenCalledWith("reopen-todo", { todo: "TODO-002" });
  });

  it("shows the command's reason when a change is refused, such as an empty title [TEST-530]", async () => {
    const onTodoAction = vi.fn<TodoAction>().mockRejectedValue(new Error("A todo needs a title; the title given is empty."));
    const view = showTodos(onTodoAction);
    fireEvent.click(within(within(view).getByRole("group", { name: "Actions for TODO-001" })).getByRole("button", { name: "Change" }));
    const form = within(view).getByRole("form", { name: "Change TODO-001" });
    expect((within(form).getByRole("textbox", { name: "Body" }) as HTMLTextAreaElement).value).toBe("Some detail.");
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
    const view = showTodos(onTodoAction, { allowed: false });
    expect(within(view).queryByRole("form")).toBeNull();
    expect(within(view).queryAllByRole("button")).toEqual([]);
    expect(view.querySelector('[data-todo-id="TODO-001"]')).not.toBeNull();
  });
});
