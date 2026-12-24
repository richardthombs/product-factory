// SPDX-License-Identifier: GPL-3.0-or-later
import { useState, type FormEvent } from "react";
import type { ProjectionViewModel, TodoCommandName, TodoStatusView, TodoView } from "../contract/projectionViewModel.js";

/**
 * Runs a todo command for the page, such as add-todo with { title, body }.
 * Rejects with the command's reason when it refuses the change.
 */
export type TodoAction = (command: TodoCommandName, args: Record<string, string | boolean>) => Promise<unknown>;

export type TodosViewProps = {
  projection: ProjectionViewModel;
  /** Makes changes; without it, or when the projection does not allow changes, the view only shows the todos. */
  onTodoAction?: TodoAction;
};

/** The actions each status offers, besides changing the title and body, which every status offers. */
export const TODO_STATUS_ACTIONS: Record<TodoStatusView, Array<{ command: TodoCommandName; label: string }>> = {
  open: [
    { command: "complete-todo", label: "Complete" },
    { command: "drop-todo", label: "Drop" },
  ],
  done: [{ command: "reopen-todo", label: "Reopen" }],
  dropped: [{ command: "recover-todo", label: "Recover" }],
};

/** How many todos are open, for the view's button; zero when there is no todo list. */
export function openTodoCount(projection: ProjectionViewModel): number {
  return projection.todos?.status === "ok" ? projection.todos.todos.filter((todo) => todo.status === "open").length : 0;
}

/**
 * The todo list: reminders kept outside the product model. Open todos are
 * listed first; done and dropped ones are in groups that start collapsed. When
 * changes are allowed, todos can be added, and each offers only the actions its
 * status allows.
 */
export function TodosView({ projection, onTodoAction }: TodosViewProps) {
  const list = projection.todos;
  const action = projection.todoChangesAllowed ? onTodoAction : undefined;
  if (!list) {
    return <p className="pf-message">This projection has no todo list.</p>;
  }
  if (list.status === "invalid") {
    return (
      <section className="pf-todos" aria-label="Todos">
        <div className="pf-banner pf-banner--error" role="alert">
          <p>
            <strong>The todo events are invalid.</strong> The todo list cannot be shown until these errors are fixed:
          </p>
          <ul>
            {list.errors.map((error, index) => (
              <li key={`${error.path}-${index}`}>
                <code>{error.path}</code>: {error.message}
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }
  const withStatus = (status: TodoStatusView) => list.todos.filter((todo) => todo.status === status);
  const open = withStatus("open");
  return (
    <section className="pf-todos" aria-label="Todos">
      {action ? <AddTodoForm onTodoAction={action} /> : null}
      <h2 className="pf-todos__heading">Open ({open.length})</h2>
      {open.length === 0 ? <p className="pf-todos__empty">There are no open todos.</p> : <TodoList todos={open} onTodoAction={action} />}
      <TodoGroup label="Done" todos={withStatus("done")} onTodoAction={action} />
      <TodoGroup label="Dropped" todos={withStatus("dropped")} onTodoAction={action} />
    </section>
  );
}

function TodoGroup({ label, todos, onTodoAction }: { label: string; todos: TodoView[]; onTodoAction?: TodoAction }) {
  return (
    <details className="pf-todos__group" data-todo-group={label.toLowerCase()}>
      <summary className="pf-todos__heading">
        {label} ({todos.length})
      </summary>
      {todos.length === 0 ? <p className="pf-todos__empty">None.</p> : <TodoList todos={todos} onTodoAction={onTodoAction} />}
    </details>
  );
}

function TodoList({ todos, onTodoAction }: { todos: TodoView[]; onTodoAction?: TodoAction }) {
  return (
    <ul className="pf-todos__list">
      {todos.map((todo) => (
        <TodoItem key={todo.id} todo={todo} onTodoAction={onTodoAction} />
      ))}
    </ul>
  );
}

/** Runs an action, keeping track of whether it is running and of the reason it was refused. */
function useTodoAction(onTodoAction: TodoAction | undefined) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  async function run(command: TodoCommandName, args: Record<string, string | boolean>): Promise<boolean> {
    if (!onTodoAction) return false;
    setBusy(true);
    setRefusal(undefined);
    try {
      await onTodoAction(command, args);
      return true;
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, refusal, run };
}

function Refusal({ text }: { text?: string }) {
  return text ? (
    <p className="pf-todos__refusal" role="alert">
      {text}
    </p>
  ) : null;
}

function AddTodoForm({ onTodoAction }: { onTodoAction: TodoAction }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const { busy, refusal, run } = useTodoAction(onTodoAction);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await run("add-todo", { title, ...(body.trim() ? { body } : {}) })) {
      setTitle("");
      setBody("");
    }
  }
  return (
    <form className="pf-todo-form" aria-label="Add a todo" onSubmit={(event) => void submit(event)}>
      <input className="pf-todo-form__title" aria-label="Title" placeholder="Something to remember" value={title} onChange={(event) => setTitle(event.target.value)} />
      <textarea className="pf-todo-form__body" aria-label="Body" placeholder="More about it, in Markdown (optional)" value={body} rows={3} onChange={(event) => setBody(event.target.value)} />
      <div className="pf-todo-form__actions">
        <button type="submit" className="pf-button" disabled={busy}>
          Add todo
        </button>
      </div>
      <Refusal text={refusal} />
    </form>
  );
}

function TodoItem({ todo, onTodoAction }: { todo: TodoView; onTodoAction?: TodoAction }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(todo.title);
  const [body, setBody] = useState(todo.body ?? "");
  const { busy, refusal, run } = useTodoAction(onTodoAction);

  function startEditing() {
    setTitle(todo.title);
    setBody(todo.body ?? "");
    setEditing(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const bodyArgs: Record<string, string | boolean> = body.trim() ? { body } : todo.body !== undefined ? { no_body: true } : {};
    if (await run("change-todo", { todo: todo.id, title, ...bodyArgs })) {
      setEditing(false);
    }
  }

  return (
    <li className={`pf-todo pf-todo--${todo.status}`} data-todo-id={todo.id}>
      {editing ? (
        <form className="pf-todo-form" aria-label={`Change ${todo.id}`} onSubmit={(event) => void save(event)}>
          <input className="pf-todo-form__title" aria-label="Title" value={title} onChange={(event) => setTitle(event.target.value)} />
          <textarea className="pf-todo-form__body" aria-label="Body" value={body} rows={4} onChange={(event) => setBody(event.target.value)} />
          <div className="pf-todo-form__actions">
            <button type="submit" className="pf-button" disabled={busy}>
              Save
            </button>
            <button type="button" className="pf-button" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="pf-todo__header">
            <h3 className="pf-todo__title">
              <code className="pf-todo__id">{todo.id}</code> {todo.title}
            </h3>
            {onTodoAction ? (
              <div className="pf-todo__actions" role="group" aria-label={`Actions for ${todo.id}`}>
                <button type="button" className="pf-button" onClick={startEditing} disabled={busy}>
                  Change
                </button>
                {TODO_STATUS_ACTIONS[todo.status].map(({ command, label }) => (
                  <button key={command} type="button" className="pf-button" onClick={() => void run(command, { todo: todo.id })} disabled={busy}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {todo.bodyHtml ? <div className="pf-markdown pf-todo__body" dangerouslySetInnerHTML={{ __html: todo.bodyHtml }} /> : null}
        </>
      )}
      <Refusal text={refusal} />
    </li>
  );
}
