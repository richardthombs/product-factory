// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewApp, type ProjectionSource, type ProjectionStreamHandlers } from "../src/client/ReviewApp.js";
import type { ProjectionResponse, ProjectionViewModel } from "../src/contract/projectionViewModel.js";
import { createProjectionFixture } from "./fixtures/projectionFixture.js";

afterEach(() => {
  cleanup();
});

/** A projection source whose stream the test drives by hand. */
function fakeSource(initialFetch?: ProjectionResponse) {
  let handlers: ProjectionStreamHandlers | undefined;
  const fetchProjection = vi.fn(async (): Promise<ProjectionResponse> => {
    if (!initialFetch) throw new Error("No projection to fetch");
    return initialFetch;
  });
  const source: ProjectionSource = {
    fetchProjection,
    subscribe(next) {
      handlers = next;
      return { close: () => undefined };
    },
  };
  return {
    source,
    fetchProjection,
    setFetchResult(response: ProjectionResponse) {
      initialFetch = response;
    },
    push(response: ProjectionResponse) {
      act(() => {
        handlers!.onOpen();
        handlers!.onProjection(response);
      });
    },
  };
}

function withProductName(name: string): ProjectionViewModel {
  const projection = createProjectionFixture();
  return { ...projection, product: { ...projection.product, name } };
}

const ok = (projection: ProjectionViewModel): ProjectionResponse => ({ status: "ok", projection });

describe("review page", () => {
  it("shows each projection pushed by the server without reloading or fetching again [TEST-211]", () => {
    const fake = fakeSource();
    render(<ReviewApp source={fake.source} />);

    fake.push(ok(withProductName("First version")));
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("First version");
    expect(screen.getByText("Live")).toBeTruthy();

    fake.push(ok(withProductName("Second version")));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Second version");
    // The same page element was updated in place, not rebuilt by a reload.
    expect(screen.getByRole("heading", { level: 1 })).toBe(heading);
    expect(fake.fetchProjection).not.toHaveBeenCalled();
  });

  it("keeps the last valid projection on screen with a banner of errors while the events are invalid [TEST-214]", () => {
    const fake = fakeSource();
    render(<ReviewApp source={fake.source} />);
    fake.push(ok(withProductName("Still shown")));

    fake.push({ status: "invalid", errors: [{ path: "product-events/2026/06/01/EVT-1.yaml", message: "Unknown capability CAP-999" }] });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Still shown");
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toContain("The event stream is now invalid");
    expect(banner.textContent).toContain("Unknown capability CAP-999");

    fake.push(ok(withProductName("Fixed")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Fixed");
  });

  it("requests a fresh projection and shows it when the user presses Refresh [TEST-215]", async () => {
    const fake = fakeSource();
    render(<ReviewApp source={fake.source} />);
    fake.push(ok(withProductName("Before checkout")));

    fake.setFetchResult(ok(withProductName("After checkout")));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    });

    expect(fake.fetchProjection).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("After checkout");
  });
});
