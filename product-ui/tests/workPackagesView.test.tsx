// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReviewApp, type ProjectionSource, type ProjectionStreamHandlers } from "../src/client/ReviewApp.js";
import type { DeliverableView, ProjectionResponse, ProjectionViewModel, WorkPackageView } from "../src/contract/projectionViewModel.js";
import { ProductModelView } from "../src/renderer/index.js";
import { createProjectionFixture } from "./fixtures/projectionFixture.js";

afterEach(() => {
  cleanup();
});

function deliverable(id: string, workPackageId: string): DeliverableView {
  return {
    kind: "deliverable",
    id,
    workPackageId,
    deliverableKind: "task",
    name: `Deliverable ${id}`,
    description: "Something to do.",
    doneWhen: "It is done.",
    outOfDate: false,
    revision: null,
    changes: [],
    criteria: [],
  };
}

function workPackage(id: string, name: string, options: { size?: string; deliverables?: string[] } = {}): WorkPackageView {
  return {
    kind: "work_package",
    id,
    name,
    brief: `Build ${name.toLowerCase()}.`,
    size: options.size ?? null,
    dependsOn: [],
    context: [],
    outOfDate: false,
    revision: null,
    changes: [],
    deliverables: (options.deliverables ?? []).map((deliverableId) => deliverable(deliverableId, id)),
  };
}

function withWorkPackages(workPackages: WorkPackageView[]): ProjectionViewModel {
  return { ...createProjectionFixture(), workPackages };
}

function openWorkPackages(): void {
  fireEvent.click(screen.getByRole("button", { name: /^Work packages/ }));
}

/** Each listed work package as "id | name | size | count", in the order shown. */
function listed(): string[] {
  const list = screen.getByRole("navigation", { name: "Work packages" });
  return [...list.querySelectorAll<HTMLElement>("[data-work-package-id]")].map((item) =>
    [
      item.querySelector(".pf-tree__id")!.textContent,
      item.querySelector(".pf-tree__summary")!.textContent,
      item.querySelector(".pf-badge--size")?.textContent ?? "-",
      item.querySelector(".pf-work-packages__count")!.textContent,
    ].join(" | "),
  );
}

describe("work packages view", () => {
  it("lists every work package in id order with its id, name, size and number of deliverables [TEST-417]", () => {
    render(
      <ProductModelView
        projection={withWorkPackages([
          workPackage("WP-010", "Tenth"),
          workPackage("WP-002", "Second", { size: "medium", deliverables: ["DEL-001", "DEL-002"] }),
          workPackage("WP-009", "Ninth", { size: "small", deliverables: ["DEL-003"] }),
        ])}
      />,
    );
    expect(screen.queryByRole("navigation", { name: "Work packages" })).toBeNull();

    openWorkPackages();

    expect(listed()).toEqual([
      "WP-002 | Second | medium | 2 deliverables",
      "WP-009 | Ninth | small | 1 deliverable",
      "WP-010 | Tenth | - | 0 deliverables",
    ]);
    expect(screen.queryByRole("navigation", { name: "Product model" })).toBeNull();

    // Choosing one selects it, and the product model view is one click away.
    fireEvent.click(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: /WP-009/ }));
    expect(screen.getByRole("region", { name: "Work package details" }).textContent).toContain("Ninth");
    fireEvent.click(screen.getByRole("button", { name: "Product model" }));
    expect(screen.getByRole("navigation", { name: "Product model" })).toBeTruthy();
  });

  it("says there are no work packages and names create-work-package [TEST-418]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);

    openWorkPackages();

    expect(screen.queryByRole("navigation", { name: "Work packages" })).toBeNull();
    expect(document.querySelector(".pf-work-packages__empty")!.textContent).toBe("There are no work packages yet. Create one with create-work-package.");
  });

  it("shows work packages and deliverables added while it is open, staying on the view [TEST-419]", () => {
    let handlers: ProjectionStreamHandlers | undefined;
    const source: ProjectionSource = {
      fetchProjection: async () => {
        throw new Error("Not fetched");
      },
      subscribe(next) {
        handlers = next;
        return { close: () => undefined };
      },
    };
    const push = (projection: ProjectionViewModel) =>
      act(() => {
        handlers!.onOpen();
        handlers!.onProjection({ status: "ok", projection } satisfies ProjectionResponse);
      });
    render(<ReviewApp source={source} />);
    push(withWorkPackages([workPackage("WP-001", "First")]));
    openWorkPackages();
    expect(listed()).toEqual(["WP-001 | First | - | 0 deliverables"]);
    const list = screen.getByRole("navigation", { name: "Work packages" });

    push(withWorkPackages([workPackage("WP-001", "First", { deliverables: ["DEL-001"] }), workPackage("WP-002", "Second")]));

    expect(listed()).toEqual(["WP-001 | First | - | 1 deliverable", "WP-002 | Second | - | 0 deliverables"]);
    expect(screen.getByRole("navigation", { name: "Work packages" })).toBe(list);
    expect(screen.getByRole("button", { name: /^Work packages/ }).getAttribute("aria-pressed")).toBe("true");
  });
});
