// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReviewApp, type ProjectionSource, type ProjectionStreamHandlers } from "../src/client/ReviewApp.js";
import type { DeliverableView, NodeTestStatusView, PlannedCriterionView, ProjectionResponse, ProjectionViewModel, WorkPackageView } from "../src/contract/projectionViewModel.js";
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
    status: "not_started",
    statusReason: null,
    evidence: null,
    deprecatedReason: null,
    testStatus: { coverage: "no_tests", neverRun: false, platforms: [] },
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
    status: "not_started",
    evidence: null,
    testStatus: { coverage: "no_tests", neverRun: false, platforms: [] },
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
/** Each listed work package as "id | name | status | progress | test status by platform", in the order shown. */
function listed(): string[] {
  const list = screen.getByRole("navigation", { name: "Work packages" });
  return [...list.querySelectorAll<HTMLElement>("[data-work-package-id]")].map((item) =>
    [
      item.querySelector(".pf-tree__id")!.textContent,
      item.querySelector(".pf-tree__summary")!.textContent,
      item.querySelector(".pf-badge--status")!.textContent,
      item.querySelector(".pf-work-packages__progress")!.textContent,
      [...item.querySelectorAll<HTMLElement>("[data-platform]")].map((icon) => `${icon.dataset.platform}:${icon.dataset.status}`).join(",") || "-",
    ].join(" | "),
  );
}

/** A test status with one platform: all passed, or none passed with one failure. */
function testStatusOn(platform: string, status: "all_passed" | "none_passed"): NodeTestStatusView {
  const passed = status === "all_passed" ? 1 : 0;
  return {
    coverage: "covered",
    neverRun: false,
    platforms: [{ platform, status, total: 1, passed, failed: 1 - passed, incomplete: 0, skipped: 0, needsRerun: 0, neverRun: 0, notApplicable: 0 }],
  };
}

/** A deliverable with a status. */
function withStatus(id: string, workPackageId: string, status: string): DeliverableView {
  return { ...deliverable(id, workPackageId), status };
}

describe("work packages view", () => {
  it("lists every work package in id order with its status, deliverables done out of all, and test status, not its size [TEST-448]", () => {
    render(
      <ProductModelView
        projection={withWorkPackages([
          workPackage("WP-010", "Tenth", { size: "large" }),
          workPackage("WP-002", "Second", {
            size: "medium",
            status: "in_progress",
            deliverables: [withStatus("DEL-001", "WP-002", "done"), withStatus("DEL-002", "WP-002", "in_progress")],
            testStatus: testStatusOn("windows", "none_passed"),
          }),
          workPackage("WP-009", "Ninth", { size: "small", status: "done", deliverables: [withStatus("DEL-003", "WP-009", "done")], testStatus: testStatusOn("windows", "all_passed") }),
        ])}
      />,
    );
    expect(screen.queryByRole("navigation", { name: "Work packages" })).toBeNull();

    openWorkPackages();

    expect(listed()).toEqual([
      "WP-002 | Second | In progress | 1 of 2 done | windows:none_passed",
      "WP-009 | Ninth | Done | 1 of 1 done | windows:all_passed",
      "WP-010 | Tenth | Not started | 0 of 0 done | -",
    ]);
    const list = screen.getByRole("navigation", { name: "Work packages" });
    expect(list.textContent).not.toMatch(/medium|small|large/);
    expect(screen.queryByRole("navigation", { name: "Product model" })).toBeNull();

    // Choosing one selects it, with its size in the details, and the product model view is one click away.
    fireEvent.click(within(list).getByRole("button", { name: /WP-009/ }));
    const details = screen.getByRole("region", { name: "Work package details" });
    expect(details.textContent).toContain("Ninth");
    expect(within(within(details).getByText("Size").closest("dl")!).getByText("small")).toBeTruthy();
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
    expect(listed()).toEqual(["WP-001 | First | Not started | 0 of 0 done | -"]);
    const list = screen.getByRole("navigation", { name: "Work packages" });

    push(withWorkPackages([workPackage("WP-001", "First", { deliverables: ["DEL-001"] }), workPackage("WP-002", "Second")]));

    expect(listed()).toEqual(["WP-001 | First | Not started | 0 of 1 done | -", "WP-002 | Second | Not started | 0 of 0 done | -"]);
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
      [".pf-details__id", ".pf-badge--deliverable-kind", ".pf-deliverable__name"].map((part) => item.querySelector(part)!.textContent).join(" "),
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

describe("criteria in deliverables", () => {
  function criterion(id: string, change: string, target: string, options: { before?: string | null; deprecatedReason?: string; unknown?: boolean } = {}): PlannedCriterionView {
    return {
      acceptanceCriterionId: id,
      change,
      outOfDate: false,
      starting: options.unknown
        ? { source: "unknown", baseBranch: null, commit: null, deliverableId: null, workPackageId: null, criterion: null }
        : {
          source: "merge_base",
          baseBranch: "origin/main",
          commit: "0123456789abcdef",
          deliverableId: null,
          workPackageId: null,
          criterion: options.before ? { revision: 1, text: options.before, deprecatedReason: null } : null,
        },
      target: { revision: 2, text: target, deprecatedReason: options.deprecatedReason ?? null },
    };
  }

  function showCriteria(criteria: PlannedCriterionView[]): void {
    const criteriaDeliverable: DeliverableView = { ...deliverable("DEL-001", "WP-001"), deliverableKind: "criteria", doneWhen: null, criteria };
    render(<ProductModelView projection={withWorkPackages([workPackage("WP-001", "Plan", { deliverables: [criteriaDeliverable] })])} />);
    openWorkPackages();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: /^WP-001/ }));
  }

  function shownCriterion(id: string): HTMLElement {
    return document.querySelector<HTMLElement>(`[data-criterion-id="${id}"]`)!;
  }

  it("shows a reworded criterion's text with the removed and added words marked [TEST-425]", () => {
    showCriteria([criterion("AC-001", "change", "Given a plan, when saved, then it can be read back.", { before: "Given a plan, when saved, then it is kept." })]);

    const shown = shownCriterion("AC-001");
    expect(shown.querySelector(".pf-badge--change")!.textContent).toBe("Change");
    const text = shown.querySelector(".pf-criterion__text")!;
    expect([...text.querySelectorAll("del")].map((part) => part.textContent)).toEqual(["is kept."]);
    expect([...text.querySelectorAll("ins")].map((part) => part.textContent)).toEqual(["can be read back."]);
    expect(text.textContent).toBe("Given a plan, when saved, then it is kept.can be read back.");
    expect(shown.querySelector(".pf-criterion__starting")!.textContent).toBe("Compared with origin/main at 0123456");
  });

  it("shows only the target text of a criterion to be added, and the reason one to be removed was deprecated [TEST-426]", () => {
    showCriteria([
      criterion("AC-001", "add", "Given a plan, when saved, then it is kept."),
      criterion("AC-002", "remove", "Given a plan, when printed, then it fits a page.", { before: "Given a plan, when printed, then it fits a page.", deprecatedReason: "Printing is out of scope." }),
    ]);

    const added = shownCriterion("AC-001");
    expect(added.querySelector(".pf-badge--change")!.textContent).toBe("Add");
    expect(added.querySelector(".pf-criterion__text")!.textContent).toBe("Given a plan, when saved, then it is kept.");
    expect(added.querySelector("del, ins")).toBeNull();
    expect(added.querySelector(".pf-criterion__starting")!.textContent).toBe("Compared with origin/main at 0123456, where it did not exist yet");

    const removed = shownCriterion("AC-002");
    expect(removed.querySelector(".pf-badge--change")!.textContent).toBe("Remove");
    expect(removed.querySelector(".pf-criterion__note")!.textContent).toBe("Deprecated: Printing is out of scope.");
  });

  it("compares a criterion with what a delivered deliverable delivered, marking the differences [TEST-467]", () => {
    const planned = criterion("AC-001", "change", "Given a plan, when saved, then it is kept with its date.");
    showCriteria([{
      ...planned,
      starting: { source: "delivered", baseBranch: null, commit: null, deliverableId: "DEL-007", workPackageId: "WP-004", criterion: { revision: 1, text: "Given a plan, when saved, then it is kept.", deprecatedReason: null } },
    }]);

    const shown = shownCriterion("AC-001");
    expect(shown.querySelector(".pf-criterion__starting")!.textContent).toBe("Compared with what DEL-007 delivered in WP-004");
    expect([...shown.querySelectorAll(".pf-criterion__text ins")].map((part) => part.textContent)).toEqual(["kept with its date."]);
  });

  it("says when a criterion's starting point is unknown, marking no differences [TEST-427]", () => {
    showCriteria([criterion("AC-001", "unknown", "Given a plan, when saved, then it is kept.", { unknown: true })]);

    const shown = shownCriterion("AC-001");
    expect(shown.querySelector(".pf-badge--change")!.textContent).toBe("Change unknown");
    expect(shown.querySelector(".pf-criterion__text")!.textContent).toBe("Given a plan, when saved, then it is kept.");
    expect(shown.querySelector("del, ins")).toBeNull();
    expect(shown.querySelector(".pf-criterion__starting")!.textContent).toBe("The starting point is unknown, so the differences cannot be shown.");
  });

  it("opens a criterion in the product model view when its id is chosen [TEST-428]", () => {
    showCriteria([criterion("AC-001", "add", "Given a plan, when saved, then it is kept.")]);

    fireEvent.click(within(shownCriterion("AC-001")).getByRole("button", { name: "AC-001" }));

    expect(screen.getByRole("button", { name: "Product model" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("region", { name: "Entity details" }).querySelector(".pf-details__title")!.textContent).toContain("AC-001");
    const row = document.querySelector(`.pf-review__tree [data-entity-id="AC-001"] .pf-tree__label`)!;
    expect(row.getAttribute("aria-current")).toBe("true");
  });
});

describe("out-of-date work", () => {
  /** The projection fixture, with AC-002 deprecated, and two work packages: WP-001 plans AC-001 and AC-002 out of date; WP-002 is current. */
  function outOfDateProjection(): ProjectionViewModel {
    const projection = structuredClone(createProjectionFixture());
    const deprecate = (node: unknown): void => {
      if (node && typeof node === "object") {
        const record = node as Record<string, unknown>;
        if (record.id === "AC-002" && record.kind === "acceptance_criterion") {
          record.deprecatedReason = "Headings are left to the viewer.";
        }
        Object.values(record).forEach(deprecate);
      }
    };
    deprecate(projection.capabilities);
    const planned = (id: string, text: string, outOfDate: boolean): PlannedCriterionView => ({
      acceptanceCriterionId: id,
      change: "add",
      outOfDate,
      starting: { source: "merge_base", baseBranch: "origin/main", commit: "0123456", deliverableId: null, workPackageId: null, criterion: null },
      target: { revision: 1, text, deprecatedReason: null },
    });
    const stale: DeliverableView = {
      ...deliverable("DEL-001", "WP-001"),
      deliverableKind: "criteria",
      doneWhen: null,
      outOfDate: true,
      criteria: [
        planned("AC-001", "Given requirements, when exported, then a file is returned.", true),
        planned("AC-002", "Given exported Markdown, when viewed, then headings are preserved.", true),
      ],
    };
    const current: DeliverableView = { ...deliverable("DEL-002", "WP-001"), name: "Docs" };
    return {
      ...projection,
      workPackages: [
        workPackage("WP-001", "Export", { outOfDate: true, deliverables: [stale, current] }),
        workPackage("WP-002", "Import", { deliverables: ["DEL-003"] }),
      ],
    };
  }

  function selectWorkPackage(id: string): HTMLElement {
    fireEvent.click(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: new RegExp(`^${id}`) }));
    return screen.getByRole("region", { name: "Work package details" });
  }

  const marked = (element: Element | null) => element?.querySelector(".pf-badge--out-of-date") !== null && element?.querySelector(".pf-badge--out-of-date") !== undefined;

  it("marks an out-of-date criterion, its deliverable and its work package, in the details and the list [TEST-430]", () => {
    render(<ProductModelView projection={outOfDateProjection()} />);
    openWorkPackages();

    const list = screen.getByRole("navigation", { name: "Work packages" });
    expect(marked(list.querySelector("[data-work-package-id='WP-001']"))).toBe(true);
    expect(marked(list.querySelector("[data-work-package-id='WP-002']"))).toBe(false);

    const details = selectWorkPackage("WP-001");
    expect(details.querySelector(".pf-work-package__out-of-date")!.textContent).toContain("Some of its acceptance criteria have changed since they were planned.");
    expect(marked(details.querySelector("[data-deliverable-id='DEL-001'] .pf-deliverable__heading"))).toBe(true);
    expect(marked(details.querySelector("[data-deliverable-id='DEL-002'] .pf-deliverable__heading"))).toBe(false);
    expect(marked(details.querySelector("[data-criterion-id='AC-001'] .pf-criterion__heading"))).toBe(true);

    expect(selectWorkPackage("WP-002").querySelector(".pf-badge--out-of-date")).toBeNull();
  });

  it("shows how an out-of-date criterion changed, or that it was deprecated, and names update-deliverable-criterion [TEST-431]", () => {
    render(<ProductModelView projection={outOfDateProjection()} />);
    openWorkPackages();
    const details = selectWorkPackage("WP-001");

    const reworded = details.querySelector("[data-criterion-id='AC-001'] .pf-criterion__out-of-date")!;
    expect(reworded.querySelector(".pf-criterion__out-of-date-what")!.textContent).toBe("Changed since it was planned. From the planned text to the text now:");
    expect([...reworded.querySelectorAll("del")].map((part) => part.textContent)).toEqual(["a file "]);
    expect([...reworded.querySelectorAll("ins")].map((part) => part.textContent)).toEqual(["Markdown "]);
    expect(reworded.querySelector(".pf-criterion__out-of-date-how")!.textContent).toBe("Bring it up to date with update-deliverable-criterion.");

    const deprecated = details.querySelector("[data-criterion-id='AC-002'] .pf-criterion__out-of-date")!;
    expect(deprecated.querySelector(".pf-criterion__out-of-date-what")!.textContent).toBe("Deprecated since it was planned: Headings are left to the viewer.");
    expect(deprecated.querySelector("del, ins")).toBeNull();
    expect(deprecated.querySelector(".pf-criterion__out-of-date-how")!.textContent).toBe("Bring it up to date with update-deliverable-criterion.");
  });
});

describe("planning shown on acceptance criteria", () => {
  function plannedProjection(): ProjectionViewModel {
    const holder: DeliverableView = {
      ...deliverable("DEL-002", "WP-003"),
      deliverableKind: "criteria",
      name: "Export criteria",
      doneWhen: null,
      criteria: [
        {
          acceptanceCriterionId: "AC-001",
          change: "add",
          outOfDate: false,
          starting: { source: "unknown", baseBranch: null, commit: null, deliverableId: null, workPackageId: null, criterion: null },
          target: { revision: 2, text: "Given requirements, when exported, then Markdown is returned.", deprecatedReason: null },
        },
      ],
    };
    return withWorkPackages([workPackage("WP-001", "Other", { deliverables: ["DEL-001"] }), workPackage("WP-003", "Exporting", { deliverables: [holder] })]);
  }

  function planning(): HTMLElement {
    return within(screen.getByRole("region", { name: "Entity details" })).getByRole("region", { name: "Planning" });
  }

  it("names the deliverable and work package holding a criterion, and opens the work package from either [TEST-432]", () => {
    for (const choose of ["DEL-002", "WP-003"]) {
      render(<ProductModelView projection={plannedProjection()} defaultSelectedId="AC-001" />);

      const holder = planning().querySelector("[data-deliverable-id='DEL-002']")!;
      expect(holder.textContent).toBe("In deliverable DEL-002 Export criteria, of work package WP-003 Exporting");

      fireEvent.click(within(holder as HTMLElement).getByRole("button", { name: choose }));

      expect(screen.getByRole("button", { name: /^Work packages/ }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("region", { name: "Work package details" }).querySelector(".pf-details__title")!.textContent).toBe("WP-003 — Exporting");
      cleanup();
    }
  });

  it("says when a criterion is not in any deliverable [TEST-433]", () => {
    render(<ProductModelView projection={plannedProjection()} defaultSelectedId="AC-002" />);

    expect(planning().textContent).toBe("PlanningNot in any deliverable.");
  });
});

describe("status and progress", () => {
  function selectWorkPackage(id: string): HTMLElement {
    fireEvent.click(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: new RegExp(`^${id}`) }));
    return screen.getByRole("region", { name: "Work package details" });
  }

  it("shows each deliverable's status and reason, and the commit and runs of a done one [TEST-449]", () => {
    const deliverables: DeliverableView[] = [
      withStatus("DEL-001", "WP-001", "not_started"),
      { ...withStatus("DEL-002", "WP-001", "in_progress"), statusReason: "The README misses the new option." },
      {
        ...withStatus("DEL-003", "WP-001", "done"),
        evidence: {
          commit: "0123456789abcdef0123456789abcdef01234567",
          runs: [
            { runId: "run-1", source: "local", platform: "windows", commit: "fedcba9876543210fedcba9876543210fedcba98", dirty: true },
            { runId: "run-2", source: "github", platform: "linux", commit: "0123456789abcdef0123456789abcdef01234567", dirty: false },
          ],
        },
      },
    ];
    render(<ProductModelView projection={withWorkPackages([workPackage("WP-001", "Plans", { status: "in_progress", deliverables })])} />);
    openWorkPackages();
    const details = selectWorkPackage("WP-001");

    expect(details.querySelector(".pf-work-package__status")!.textContent).toContain("In progress 1 of 3 done");
    const shown = (id: string) => details.querySelector<HTMLElement>(`[data-deliverable-id='${id}']`)!;
    expect(shown("DEL-001").querySelector(".pf-deliverable__status")!.textContent).toBe("Not started");
    expect(shown("DEL-001").querySelector(".pf-deliverable__evidence, .pf-deliverable__status-reason")).toBeNull();
    expect(shown("DEL-002").querySelector(".pf-deliverable__status")!.textContent).toBe("In progress");
    expect(shown("DEL-002").querySelector(".pf-deliverable__status-reason")!.textContent).toBe("Status reason: The README misses the new option.");
    expect(shown("DEL-003").querySelector(".pf-deliverable__status")!.textContent).toBe("Done");
    const evidence = shown("DEL-003").querySelector(".pf-deliverable__evidence")!;
    expect(evidence.querySelector("p")!.textContent).toBe("Done at: 0123456");
    expect([...evidence.querySelectorAll("li")].map((run) => run.textContent)).toEqual([
      "run-1: windows, local, at fedcba9, with uncommitted changes",
      "run-2: linux, imported from github, at 0123456",
    ]);
  });

  it("shows Done beside a failed test status, for the deliverable and its work package [TEST-450]", () => {
    const failing = testStatusOn("linux", "none_passed");
    const done: DeliverableView = {
      ...withStatus("DEL-001", "WP-001", "done"),
      deliverableKind: "criteria",
      doneWhen: null,
      testStatus: failing,
      evidence: { commit: "0123456789abcdef0123456789abcdef01234567", runs: [] },
    };
    render(<ProductModelView projection={withWorkPackages([workPackage("WP-001", "Plans", { status: "done", deliverables: [done], testStatus: failing })])} />);
    openWorkPackages();

    expect(listed()).toEqual(["WP-001 | Plans | Done | 1 of 1 done | linux:none_passed"]);
    const status = selectWorkPackage("WP-001").querySelector("[data-deliverable-id='DEL-001'] .pf-deliverable__status")!;
    expect(status.querySelector(".pf-badge--status")!.textContent).toBe("Done");
    expect(status.querySelector<HTMLElement>("[data-platform='linux']")!.dataset.status).toBe("none_passed");
  });
});
describe("delivered work packages and deprecated deliverables", () => {
  it("shows each status, marks a delivered work package as locked, and leaves a deprecated deliverable out of the count [TEST-470]", () => {
    const commit = "0123456789abcdef0123456789abcdef01234567";
    const deprecated: DeliverableView = { ...withStatus("DEL-004", "WP-002", "not_started"), deprecatedReason: "Covered elsewhere." };
    render(
      <ProductModelView
        projection={withWorkPackages([
          workPackage("WP-001", "Delivered", { status: "delivered", deliverables: [withStatus("DEL-001", "WP-001", "done")], evidence: { commit, runs: [] } }),
          workPackage("WP-002", "Doing", { status: "in_progress", deliverables: [withStatus("DEL-002", "WP-002", "done"), withStatus("DEL-003", "WP-002", "in_progress"), deprecated] }),
          workPackage("WP-003", "Finished", { status: "done", deliverables: [withStatus("DEL-005", "WP-003", "done")] }),
          workPackage("WP-004", "Waiting", { deliverables: [withStatus("DEL-006", "WP-004", "not_started")] }),
        ])}
      />,
    );
    openWorkPackages();

    expect(listed()).toEqual([
      "WP-001 | Delivered | Delivered | 1 of 1 done | -",
      "WP-002 | Doing | In progress | 1 of 2 done | -",
      "WP-003 | Finished | Done | 1 of 1 done | -",
      "WP-004 | Waiting | Not started | 0 of 1 done | -",
    ]);
    const row = (id: string) => document.querySelector<HTMLElement>(`[data-work-package-id="${id}"]`)!;
    expect(row("WP-001").querySelector("[data-locked]")!.textContent).toBe("Locked");
    expect(["WP-002", "WP-003", "WP-004"].map((id) => row(id).querySelector("[data-locked]"))).toEqual([null, null, null]);

    const select = (id: string) => {
      fireEvent.click(within(screen.getByRole("navigation", { name: "Work packages" })).getByRole("button", { name: new RegExp(`^${id}`) }));
      return screen.getByRole("region", { name: "Work package details" });
    };
    const delivered = select("WP-001");
    expect(delivered.querySelector(".pf-work-package__status .pf-badge--status")!.textContent).toBe("Delivered");
    const locked = delivered.querySelector(".pf-work-package__locked")!;
    expect(locked.textContent).toContain("Locked. Delivered: no command can change it or its deliverables");
    expect(locked.querySelector(".pf-deliverable__evidence p")!.textContent).toBe("Delivered at: 0123456");

    const doing = select("WP-002");
    expect(doing.querySelector(".pf-work-package__locked")).toBeNull();
    expect(doing.querySelector(".pf-work-package__status")!.textContent).toContain("In progress 1 of 2 done");
    const shownDeprecated = doing.querySelector<HTMLElement>("[data-deliverable-id='DEL-004']")!;
    expect(shownDeprecated.classList.contains("pf-deliverable--deprecated")).toBe(true);
    expect(shownDeprecated.querySelector(".pf-deliverable__status .pf-badge--status")!.textContent).toBe("Deprecated");
    expect(shownDeprecated.querySelector(".pf-deliverable__deprecated")!.textContent).toBe("Deprecated: Covered elsewhere.");

    expect(select("WP-003").querySelector(".pf-work-package__status .pf-badge--status")!.textContent).toBe("Done");
    expect(select("WP-004").querySelector(".pf-work-package__status .pf-badge--status")!.textContent).toBe("Not started");
  });
});

describe("the work package details panel", () => {
  it("scrolls back to the top when another work package is selected [TEST-488]", () => {
    render(<ProductModelView projection={withWorkPackages([workPackage("WP-001", "First"), workPackage("WP-002", "Second")])} />);
    openWorkPackages();
    const list = screen.getByRole("navigation", { name: "Work packages" });
    const details = screen.getByRole("region", { name: "Work package details" });

    fireEvent.click(within(list).getByRole("button", { name: /^WP-001/ }));
    details.scrollTop = 500;
    fireEvent.click(within(list).getByRole("button", { name: /^WP-002/ }));
    expect(details.querySelector(".pf-details__id")!.textContent).toBe("WP-002");
    expect(details.scrollTop).toBe(0);
  });
});