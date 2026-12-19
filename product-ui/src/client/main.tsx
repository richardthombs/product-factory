import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ProjectionResponse, ProjectionValidationError } from "../contract/projectionViewModel.js";
import { ProductModelView } from "../renderer/index.js";
import "./styles.css";

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; response: ProjectionResponse }
  | { kind: "failed"; message: string };

function App() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/projection", { cache: "no-store" });
      const body = (await response.json()) as ProjectionResponse;
      setState({ kind: "ready", response: body });
    } catch (error) {
      setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === "loading") {
    return <p className="pf-message">Loading projection…</p>;
  }

  if (state.kind === "failed") {
    return <p className="pf-message pf-message--error">Could not load the projection: {state.message}</p>;
  }

  if (state.response.status === "invalid") {
    return <ValidationErrors errors={state.response.errors} />;
  }

  return <ProductModelView projection={state.response.projection} />;
}

function ValidationErrors({ errors }: { errors: ProjectionValidationError[] }) {
  return (
    <div className="pf-message pf-message--error">
      <h1>The event stream is invalid</h1>
      <p>The product model cannot be projected until these errors are fixed:</p>
      <ul>
        {errors.map((error, index) => (
          <li key={`${error.path}-${index}`}>
            <code>{error.path}</code>: {error.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

const container = document.getElementById("root");
if (!container) {
  throw new Error("Missing #root element");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
