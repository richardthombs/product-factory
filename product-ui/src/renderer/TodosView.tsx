// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ProjectionViewModel, TodoCommandName, TodoStatusView, TodoView } from "../contract/projectionViewModel.js";

/**
 * Runs a todo command for the page, such as add-todo with { title, body }.
 * Resolves with the command's result, such as { todo_id }, and rejects with the
 * command's reason when it refuses the change.
 */
export type TodoAction = (command: TodoCommandName, args: Record<string, string | boolean>) => Promise<unknown>;

export type TodosViewProps = {
  projection: ProjectionViewModel;
  /** The selected todo, if any. */
  selectedId?: string;
  onSelect: (id: string | undefined) => void;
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

/** The groups of the todo tree, in order. Open starts expanded; done and dropped start collapsed. */
const TODO_GROUPS: Array<{ status: TodoStatusView; label: string; expanded: boolean }> = [
  { status: "open", label: "Open", expanded: true },
  { status: "done", label: "Done", expanded: false },
  { status: "dropped", label: "Dropped", expanded: false },
];

const STATUS_LABELS: Record<TodoStatusView, string> = { open: "Open", done: "Done", dropped: "Dropped" };

/** How many todos are open, for the view's button; zero when there is no todo list. */
export function openTodoCount(projection: ProjectionViewModel): number {
  return projection.todos?.status === "ok" ? projection.todos.todos.filter((todo) => todo.status === "open").length : 0;
}

/** What the right-hand side shows: the selected todo, or the editor for a new todo or for changing one. */
type Mode = { kind: "show" } | { kind: "add" } | { kind: "change"; todo: TodoView };

/**
 * The todo list: reminders kept outside the product model. Like the other
 * views, a tree on the left, here of the todos in Open, Done and Dropped
 * groups, and on the right the selected todo, or the editor. Todos can be added
 * and changed only when the projection allows it.
 */
export function TodosView({ projection, selectedId, onSelect, onTodoAction }: TodosViewProps) {
  const list = projection.todos;
  const action = projection.todoChangesAllowed ? onTodoAction : undefined;
  const [mode, setMode] = useState<Mode>({ kind: "show" });
  const [expanded, setExpanded] = useState<ReadonlyMap<TodoStatusView, boolean>>(() => new Map(TODO_GROUPS.map((group) => [group.status, group.expanded])));
  const details = useRef<HTMLElement>(null);
  useEffect(() => {
    if (details.current) details.current.scrollTop = 0;
  }, [selectedId, mode.kind]);

  if (!list) {
    return <p className="pf-message">This projection has no todo list.</p>;
  }
  if (list.status === "invalid") {
    return (
      <section className="pf-todos pf-todos--invalid" aria-label="Todos">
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

  const selected = list.todos.find((todo) => todo.id === selectedId);
  const select = (id: string) => {
    setMode({ kind: "show" });
    onSelect(id);
  };
  let right: ReactNode;
  if (action && mode.kind === "add") {
    right = (
      <TodoEditor
        key="add"
        heading="New todo"
        saveLabel="Add todo"
        onCancel={() => setMode({ kind: "show" })}
        onSave={async (title, body) => {
          const result = (await action("add-todo", { title, ...(body.trim() ? { body } : {}) })) as { todo_id?: string } | undefined;
          setMode({ kind: "show" });
          if (result?.todo_id) onSelect(result.todo_id);
        }}
      />
    );
  } else if (action && mode.kind === "change") {
    const todo = mode.todo;
    right = (
      <TodoEditor
        key={`change-${todo.id}`}
        heading={`Change ${todo.id}`}
        saveLabel="Save"
        title={todo.title}
        body={todo.body}
        onCancel={() => setMode({ kind: "show" })}
        onSave={async (title, body) => {
          const bodyArgs: Record<string, string | boolean> = body.trim() ? { body } : todo.body !== undefined ? { no_body: true } : {};
          await action("change-todo", { todo: todo.id, title, ...bodyArgs });
          setMode({ kind: "show" });
        }}
      />
    );
  } else if (selected) {
    right = <TodoDetails key={selected.id} todo={selected} onTodoAction={action} onChange={() => setMode({ kind: "change", todo: selected })} />;
  } else if (selectedId) {
    right = <p className="pf-message">{selectedId} is not in the todo list yet.</p>;
  } else {
    right = <p className="pf-message">{list.todos.length === 0 ? "There are no todos yet." : "Choose a todo to see it."}</p>;
  }

  return (
    <div className="pf-review__body pf-todos" role="region" aria-label="Todos">
      <nav className="pf-review__tree" aria-label="Todo list">
        {action ? (
          <button type="button" className="pf-button pf-todos__add" aria-pressed={mode.kind === "add"} onClick={() => setMode({ kind: "add" })}>
            Add todo
          </button>
        ) : null}
        <ul className="pf-tree__root">
          {TODO_GROUPS.map((group) => {
            const todos = list.todos.filter((todo) => todo.status === group.status);
            const open = expanded.get(group.status) ?? group.expanded;
            const toggle = () => setExpanded((current) => new Map(current).set(group.status, !open));
            return (
              <li key={group.status} className="pf-tree__item pf-tree__item--todo-group" data-todo-group={group.status}>
                <div className="pf-tree__row">
                  <button type="button" className="pf-tree__toggle" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${group.label}`} onClick={toggle}>
                    {open ? "▾" : "▸"}
                  </button>
                  <button type="button" className="pf-tree__label" onClick={toggle}>
                    <span className="pf-tree__summary">
                      {group.label} ({todos.length})
                    </span>
                  </button>
                </div>
                {open ? (
                  <ul className="pf-tree__children">
                    {todos.length === 0 ? <li className="pf-todos__empty">None.</li> : null}
                    {todos.map((todo) => (
                      <li key={todo.id} className="pf-tree__item pf-tree__item--todo" data-todo-id={todo.id}>
                        <div className="pf-tree__row">
                          <button
                            type="button"
                            className="pf-tree__label"
                            aria-current={todo.id === selectedId && mode.kind !== "add" ? "true" : undefined}
                            onClick={() => select(todo.id)}
                          >
                            <span className="pf-tree__id">{todo.id}</span>
                            <span className="pf-tree__summary">{todo.title}</span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>
      <section ref={details} className="pf-review__details" aria-label="Todo details">
        {right}
      </section>
    </div>
  );
}

/** Runs an action, keeping track of whether it is running and of the reason it was refused. */
function useRefusal() {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  async function attempt(work: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setRefusal(undefined);
    try {
      await work();
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  return { busy, refusal, attempt };
}

function Refusal({ text }: { text?: string }) {
  return text ? (
    <p className="pf-todos__refusal" role="alert">
      {text}
    </p>
  ) : null;
}

function TodoDetails({ todo, onTodoAction, onChange }: { todo: TodoView; onTodoAction?: TodoAction; onChange: () => void }) {
  const { busy, refusal, attempt } = useRefusal();
  return (
    <article className="pf-details__entity pf-details__entity--todo" data-todo-id={todo.id}>
      <p className="pf-details__kind">Todo</p>
      <div className="pf-todo__header">
        <h2 className="pf-details__title pf-todo__title">
          <span className="pf-details__id">{todo.id}</span> {todo.title}
        </h2>
        {onTodoAction ? (
          <div className="pf-todo__actions" role="group" aria-label={`Actions for ${todo.id}`}>
            <button type="button" className="pf-button" onClick={onChange} disabled={busy}>
              Change
            </button>
            {TODO_STATUS_ACTIONS[todo.status].map(({ command, label }) => (
              <button key={command} type="button" className="pf-button" onClick={() => void attempt(() => onTodoAction(command, { todo: todo.id }))} disabled={busy}>
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <Refusal text={refusal} />
      {todo.bodyHtml ? (
        <div className="pf-details__description pf-markdown pf-todo__body" dangerouslySetInnerHTML={{ __html: todo.bodyHtml }} />
      ) : (
        <p className="pf-todos__empty">No body.</p>
      )}
      <dl className="pf-details__facts">
        <div className="pf-details__fact">
          <dt>Status</dt>
          <dd>{STATUS_LABELS[todo.status]}</dd>
        </div>
        <div className="pf-details__fact">
          <dt>Added</dt>
          <dd>{todo.addedAt}</dd>
        </div>
        <div className="pf-details__fact">
          <dt>Last changed</dt>
          <dd>{todo.changedAt}</dd>
        </div>
      </dl>
    </article>
  );
}

function TodoEditor(props: { heading: string; saveLabel: string; title?: string; body?: string; onSave: (title: string, body: string) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState(props.title ?? "");
  const [body, setBody] = useState(props.body ?? "");
  const { busy, refusal, attempt } = useRefusal();
  function submit(event: FormEvent) {
    event.preventDefault();
    void attempt(() => props.onSave(title, body));
  }
  return (
    <form className="pf-details__entity pf-todo-form" aria-label={props.heading} onSubmit={submit}>
      <p className="pf-details__kind">Todo</p>
      <h2 className="pf-details__title">{props.heading}</h2>
      <label className="pf-todo-form__label" htmlFor="pf-todo-title">
        Title
      </label>
      <input id="pf-todo-title" className="pf-todo-form__title" aria-label="Title" placeholder="Something to remember" value={title} autoFocus onChange={(event) => setTitle(event.target.value)} />
      <label className="pf-todo-form__label" htmlFor="pf-todo-body">
        Body, in Markdown (optional)
      </label>
      <textarea id="pf-todo-body" className="pf-todo-form__body" aria-label="Body" value={body} rows={14} onChange={(event) => setBody(event.target.value)} />
      <div className="pf-todo-form__actions">
        <button type="submit" className="pf-button" disabled={busy}>
          {props.saveLabel}
        </button>
        <button type="button" className="pf-button" onClick={props.onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
      <Refusal text={refusal} />
    </form>
  );
}
