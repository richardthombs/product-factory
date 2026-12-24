// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectionResponse, ProjectionValidationError, ProjectionViewModel, TodoCommandName } from "../contract/projectionViewModel.js";
import { ProductModelView } from "../renderer/index.js";

export const PROJECTION_URL = "/api/projection";
export const PROJECTION_STREAM_URL = "/api/projection/stream";
export const PROJECTION_STREAM_EVENT = "projection";
export const TODO_API_URL = "/api/todos/";

export type ProjectionStreamHandlers = {
  onProjection(response: ProjectionResponse): void;
  onOpen(): void;
  onError(): void;
};

export type ProjectionSource = {
  /** Requests a fresh projection; the server re-projects from the event files. */
  fetchProjection(): Promise<ProjectionResponse>;
  /**
   * Opens the stream of projections the server pushes after every
   * notification. Returns undefined if streaming is unavailable.
   */
  subscribe(handlers: ProjectionStreamHandlers): { close(): void } | undefined;
  /** Runs a todo command on the server; rejects with the command's reason when it is refused. */
  todoAction?(command: TodoCommandName, args: Record<string, string | boolean>): Promise<unknown>;
};

export const serverProjectionSource: ProjectionSource = {
  async fetchProjection() {
    const response = await fetch(PROJECTION_URL, { cache: "no-store" });
    return (await response.json()) as ProjectionResponse;
  },
  subscribe({ onProjection, onOpen, onError }) {
    if (typeof EventSource === "undefined") {
      return undefined;
    }
    // EventSource reconnects by itself, and the server sends the current
    // projection on every connection, so a restarted server is caught up with.
    const source = new EventSource(PROJECTION_STREAM_URL);
    source.addEventListener(PROJECTION_STREAM_EVENT, (event) => {
      onProjection(JSON.parse((event as MessageEvent<string>).data) as ProjectionResponse);
    });
    source.addEventListener("open", onOpen);
    source.addEventListener("error", onError);
    return { close: () => source.close() };
  },
  async todoAction(command, args) {
    const response = await fetch(`${TODO_API_URL}${command}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args) });
    const result = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) {
      throw new Error(result.error ?? `The server refused the change (${response.status}).`);
    }
    return result;
  },
};

type ReviewState = {
  /** The most recent valid projection; kept on screen while the event stream is invalid. */
  projection?: ProjectionViewModel;
  errors?: ProjectionValidationError[];
  failure?: string;
  live: boolean;
  refreshing: boolean;
};

export type ReviewAppProps = {
  source?: ProjectionSource;
};

/**
 * The review page: shows the projection the server pushes after every change,
 * keeps the last valid projection on screen when the events become invalid,
 * and lets the user ask for a fresh projection at any time.
 */
export function ReviewApp({ source = serverProjectionSource }: ReviewAppProps) {
  const [state, setState] = useState<ReviewState>({ live: false, refreshing: false });
  const received = useRef(false);

  const apply = useCallback((response: ProjectionResponse) => {
    received.current = true;
    setState((current) =>
      response.status === "ok"
        ? { ...current, projection: response.projection, errors: undefined, failure: undefined }
        : { ...current, errors: response.errors, failure: undefined },
    );
  }, []);

  const refresh = useCallback(async () => {
    setState((current) => ({ ...current, refreshing: true }));
    try {
      apply(await source.fetchProjection());
    } catch (error) {
      setState((current) => ({ ...current, failure: error instanceof Error ? error.message : String(error) }));
    } finally {
      setState((current) => ({ ...current, refreshing: false }));
    }
  }, [apply, source]);

  useEffect(() => {
    const stream = source.subscribe({
      onProjection: apply,
      onOpen: () => setState((current) => ({ ...current, live: true })),
      onError: () => {
        setState((current) => ({ ...current, live: false }));
        // Without a first projection from the stream, fall back to asking for one.
        if (!received.current) {
          void refresh();
        }
      },
    });
    if (!stream) {
      void refresh();
    }
    return () => stream?.close();
  }, [apply, refresh, source]);

  const { projection, errors, failure } = state;

  if (!projection) {
    if (errors) {
      return <ValidationErrors errors={errors} />;
    }
    if (failure) {
      return <p className="pf-message pf-message--error">Could not load the projection: {failure}</p>;
    }
    return <p className="pf-message">Loading projection…</p>;
  }

  const actions = (
    <>
      <span className={`pf-live${state.live ? " pf-live--on" : ""}`} title={state.live ? "The page updates by itself when product events or test results change." : "Not receiving updates. Use Refresh to see changes."}>
        {state.live ? "Live" : "Not live"}
      </span>
      <button type="button" className="pf-button" onClick={() => void refresh()} disabled={state.refreshing}>
        {state.refreshing ? "Refreshing…" : "Refresh"}
      </button>
    </>
  );

  return (
    <>
      {errors ? <InvalidEventsBanner errors={errors} /> : null}
      {failure ? (
        <p className="pf-banner pf-banner--error" role="alert">
          Could not refresh the projection: {failure}
        </p>
      ) : null}
      <ProductModelView projection={projection} headerActions={actions} onTodoAction={source.todoAction ? (command, args) => source.todoAction!(command, args) : undefined} />
    </>
  );
}

function InvalidEventsBanner({ errors }: { errors: ProjectionValidationError[] }) {
  return (
    <div className="pf-banner pf-banner--error" role="alert">
      <p>
        <strong>The event stream is now invalid.</strong> Showing the last valid projection until these errors are fixed:
      </p>
      <ErrorList errors={errors} />
    </div>
  );
}

function ValidationErrors({ errors }: { errors: ProjectionValidationError[] }) {
  return (
    <div className="pf-message pf-message--error">
      <h1>The event stream is invalid</h1>
      <p>The product model cannot be projected until these errors are fixed:</p>
      <ErrorList errors={errors} />
    </div>
  );
}

function ErrorList({ errors }: { errors: ProjectionValidationError[] }) {
  return (
    <ul>
      {errors.map((error, index) => (
        <li key={`${error.path}-${index}`}>
          <code>{error.path}</code>: {error.message}
        </li>
      ))}
    </ul>
  );
}
