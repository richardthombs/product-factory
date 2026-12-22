// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReviewApp, type ProjectionSource, type ProjectionStreamHandlers } from "../src/client/ReviewApp.js";
import type { DeliverableView, ProjectionResponse, ProjectionViewModel, WorkPackageView } from "../src/contract/projectionViewModel.js";
import { ProductModelView } from "../src/renderer/index.js";
import { markdownToHtml } from "../src/server/markdown.js";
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

function workPackage(
  id: string,
  name: string,
  options: { size?: string; deliverables?: Array<string | DeliverableView> } & Partial<Omit<WorkPackageView, "size" | "deliverables">> = {},
): WorkPackageView {
  const { size, deliverables, ...overrides } = options;
  const brief = overrides.brief ?? `Build ${name.toLowerCase()}.`;
  return {
    kind: "work_package",
    id,
    name,
    brief,
    briefHtml: markdownToHtml(brief),
    size: size ?? null,
    dependsOn: [],
    context: [],
    outOfDate: false,
    revision: null,
    changes: [],
    deliverables: (deliverables ?? []).map((item) => (typeof item === "string" ? deliverable(item, id) : item)),
    ...overrides,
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

describe("work package details", () => {
  function select(id: string): HTMLElement {
    fireEvent.click(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: new RegExp(`^${id}`) }));
    return screen.getByRole("region", { name: "Work package details" });
  }

  it("shows the brief formatted as Markdown, with its size [TEST-423]", () => {
    const brief = "Build the view.\n\n## Design\n\n- one, *in time*\n- two\n\nUse `briefHtml`, as [the docs](https://example.com/docs) say:\n\n```ts\nconst x = 1;\n```";
    render(<ProductModelView projection={withWorkPackages([workPackage("WP-001", "View", { size: "large", brief })])} />);
    openWorkPackages();

    const details = select("WP-001");

    const shown = details.querySelector<HTMLElement>(".pf-work-package__brief")!;
    expect(within(shown).getByRole("heading", { name: "Design" }).tagName).toBe("H2");
    expect(within(shown).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["one, in time", "two"]);
    expect(shown.querySelector("em")!.textContent).toBe("in time");
    expect(within(shown).getByRole("link", { name: "the docs" }).getAttribute("href")).toBe("https://example.com/docs");
    expect([...shown.querySelectorAll("code")].map((code) => code.textContent)).toEqual(["briefHtml", "const x = 1;\n"]);
    expect(shown.textContent).not.toMatch(/##|\*in time\*|`|\]\(/);
    const facts = within(details).getByText("Size").closest("dl")!;
    expect(within(facts).getByText("large")).toBeTruthy();
  });

  it("lists the work packages it depends on, those needing it and those it refers to, and selects one when chosen [TEST-421]", () => {
    render(
      <ProductModelView
        projection={withWorkPackages([
          workPackage("WP-001", "Base"),
          workPackage("WP-002", "Middle", { dependsOn: ["WP-001"], context: ["WP-004"] }),
          workPackage("WP-003", "Top", { dependsOn: ["WP-002"] }),
          workPackage("WP-004", "Design"),
        ])}
      />,
    );
    openWorkPackages();

    const links = within(select("WP-002")).getByRole("region", { name: "Links" });
    const groups = [...links.querySelectorAll(".pf-work-package__link-group")].map((group) =>
      [...group.children].map((child) => child.textContent).join(" | "),
    );
    expect(groups).toEqual(["Depends on | WP-001 Base", "Needed by | WP-003 Top", "Refers to for context | WP-004 Design"]);

    fireEvent.click(within(links).getByRole("button", { name: "WP-003" }));
    const details = screen.getByRole("region", { name: "Work package details" });
    expect(details.querySelector(".pf-details__title")!.textContent).toBe("WP-003 — Top");
    expect(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: /^WP-003/ }).getAttribute("aria-current")).toBe("true");

    const base = within(select("WP-001")).getByRole("region", { name: "Links" });
    expect([...base.querySelectorAll(".pf-work-package__link-group")].map((group) => group.textContent)).toEqual(["Needed byWP-002 Middle"]);
  });

  it("shows each deliverable's id, kind, name and description, and what done means for tasks and owner actions [TEST-422]", () => {
    const deliverables: DeliverableView[] = [
      { ...deliverable("DEL-001", "WP-001"), deliverableKind: "criteria", name: "Behaviour", description: "The view's criteria.", doneWhen: null },
      { ...deliverable("DEL-002", "WP-001"), deliverableKind: "task", name: "Docs", description: "Describe the view.", doneWhen: "The README describes it." },
      { ...deliverable("DEL-003", "WP-001"), deliverableKind: "owner_action", name: "Review", description: "Look at it.", doneWhen: "The owner says it is fine." },
    ];
    render(<ProductModelView projection={withWorkPackages([workPackage("WP-001", "View", { deliverables })])} />);
    openWorkPackages();

    const shown = [...select("WP-001").querySelectorAll<HTMLElement>("[data-deliverable-id]")].map((item) => [
      item.querySelector(".pf-deliverable__heading")!.textContent,
      item.querySelector(".pf-deliverable__description")!.textContent,
      item.querySelector(".pf-deliverable__done-when")?.textContent ?? null,
    ]);
    expect(shown).toEqual([
      ["DEL-001 Criteria Behaviour", "The view's criteria.", null],
      ["DEL-002 Task Docs", "Describe the view.", "Done when: The README describes it."],
      ["DEL-003 Owner action Review", "Look at it.", "Done when: The owner says it is fine."],
    ]);
  });
});
