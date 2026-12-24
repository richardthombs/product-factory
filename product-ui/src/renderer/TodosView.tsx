// SPDX-License-Identifier: GPL-3.0-or-later
import type { ProjectionViewModel, TodoStatusView, TodoView } from "../contract/projectionViewModel.js";

export type TodosViewProps = {
  projection: ProjectionViewModel;
};

/** How many todos are open, for the view's button; zero when there is no todo list. */
export function openTodoCount(projection: ProjectionViewModel): number {
  return projection.todos?.status === "ok" ? projection.todos.todos.filter((todo) => todo.status === "open").length : 0;
}

/**
 * The todo list: reminders kept outside the product model. Open todos are
 * listed first; done and dropped ones are in groups that start collapsed.
 */
export function TodosView({ projection }: TodosViewProps) {
  const list = projection.todos;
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
      <h2 className="pf-todos__heading">Open ({open.length})</h2>
      {open.length === 0 ? <p className="pf-todos__empty">There are no open todos.</p> : <TodoList todos={open} />}
      <TodoGroup label="Done" todos={withStatus("done")} />
      <TodoGroup label="Dropped" todos={withStatus("dropped")} />
    </section>
  );
}

function TodoGroup({ label, todos }: { label: string; todos: TodoView[] }) {
  return (
    <details className="pf-todos__group" data-todo-group={label.toLowerCase()}>
      <summary className="pf-todos__heading">
        {label} ({todos.length})
      </summary>
      {todos.length === 0 ? <p className="pf-todos__empty">None.</p> : <TodoList todos={todos} />}
    </details>
  );
}

function TodoList({ todos }: { todos: TodoView[] }) {
  return (
    <ul className="pf-todos__list">
      {todos.map((todo) => (
        <li key={todo.id} className={`pf-todo pf-todo--${todo.status}`} data-todo-id={todo.id}>
          <h3 className="pf-todo__title">
            <code className="pf-todo__id">{todo.id}</code> {todo.title}
          </h3>
          {todo.bodyHtml ? <div className="pf-markdown pf-todo__body" dangerouslySetInnerHTML={{ __html: todo.bodyHtml }} /> : null}
        </li>
      ))}
    </ul>
  );
}
