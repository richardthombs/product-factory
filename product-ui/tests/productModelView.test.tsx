// @vitest-environment jsdom
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProductModelView, UNTESTED_DESCRIPTION } from "../src/renderer/index.js";
import { createProjectionFixture } from "./fixtures/projectionFixture.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function treeItem(id: string): HTMLElement {
  const item = document.querySelector<HTMLElement>(`.pf-review__tree [data-entity-id="${id}"]`);
  if (!item) {
    throw new Error(`No tree item for ${id}`);
  }
  return item;
}

function selectInTree(id: string): void {
  const row = treeItem(id).querySelector<HTMLElement>(":scope > .pf-tree__row")!;
  fireEvent.click(within(row).getByRole("button", { name: new RegExp(`^${id}`) }));
}

/** Features start collapsed; expand one to reach its requirements, criteria and tests. */
function expandInTree(id: string): void {
  fireEvent.click(screen.getByRole("button", { name: `Expand ${id}` }));
}

function detailsPanel(): HTMLElement {
  return screen.getByRole("region", { name: "Entity details" });
}

describe("ProductModelView", () => {
  it("renders the product hierarchy from capabilities down to linked tests [TEST-040]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    expandInTree("FEAT-001");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Example Product");
    for (const id of ["CAP-001", "FEAT-001", "REQ-001", "AC-001", "AC-002", "TEST-001"]) {
      expect(treeItem(id)).toBeTruthy();
    }

    // Each level is nested inside its parent.
    expect(treeItem("CAP-001").contains(treeItem("FEAT-001"))).toBe(true);
    expect(treeItem("FEAT-001").contains(treeItem("REQ-001"))).toBe(true);
    expect(treeItem("REQ-001").contains(treeItem("AC-001"))).toBe(true);
    expect(treeItem("AC-001").contains(treeItem("TEST-001"))).toBe(true);
  });

  it("shows status, derived revision and last affecting event for the selected entity [TEST-045]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    expandInTree("FEAT-001");

    selectInTree("FEAT-001");

    const details = detailsPanel();
    expect(details.textContent).toContain("FEAT-001");
    expect(details.textContent).toContain("Export to Markdown");
    expect(details.textContent).toContain("In delivery");
    expect(details.textContent).toContain("Implementation started.");
    const facts = within(details).getByText("Revision").closest("dl")!;
    expect(within(facts).getByText("3")).toBeTruthy();
    expect(within(facts).getByText("EVT-20260601-0009")).toBeTruthy();

    selectInTree("TEST-001");
    expect(detailsPanel().textContent).toContain("tests/export.test.ts");
    expect(detailsPanel().textContent).toContain("exports requirements as markdown");
  });

  it("marks acceptance criteria that have no linked tests as untested [TEST-046]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    expandInTree("FEAT-001");

    const untestedRow = treeItem("AC-002").querySelector(":scope > .pf-tree__row")!;
    const testedRow = treeItem("AC-001").querySelector(":scope > .pf-tree__row")!;
    expect(untestedRow.querySelector('[data-test-status="no_tests"]')).not.toBeNull();
    expect(testedRow.querySelector('[data-test-status="no_tests"]')).toBeNull();

    // The product has a criterion without tests, so it is only partly covered.
    const summary = screen.getByLabelText("Projection summary");
    expect(summary.querySelector('[data-test-status="partial_coverage"]')).not.toBeNull();

    selectInTree("AC-002");
    expect(detailsPanel().textContent).toContain("No tests are linked to this acceptance criterion.");
  });

  it("renders from a serialised projection document without network access [TEST-047]", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("The renderer must not use the network");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const projection = JSON.parse(JSON.stringify(createProjectionFixture()));
    render(<ProductModelView projection={projection} />);
    expandInTree("FEAT-001");

    expect(treeItem("TEST-001")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps renderer imports limited to React and the projection contract [TEST-048]", async () => {
    const rendererRoot = path.resolve(import.meta.dirname, "../src/renderer");
    const files = (await readdir(rendererRoot)).filter((file) => /\.tsx?$/.test(file));
    expect(files.length).toBeGreaterThan(0);

    const allowed = (specifier: string) =>
      specifier === "react"
      || specifier.startsWith("./")
      || specifier.startsWith("../contract/");

    for (const file of files) {
      const source = await readFile(path.join(rendererRoot, file), "utf8");
      const specifiers = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
      const disallowed = specifiers.filter((specifier) => !allowed(specifier));
      expect(disallowed, `${file} imports ${disallowed.join(", ")}`).toEqual([]);
    }
  });

  it("shows the selected entity followed by its full tree of descendants with complete text [TEST-050]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);

    selectInTree("FEAT-001");

    const subtree = within(detailsPanel()).getByRole("region", { name: "Contents of FEAT-001" });
    const item = (id: string) => subtree.querySelector<HTMLElement>(`[data-entity-id="${id}"]`);
    for (const id of ["REQ-001", "AC-001", "AC-002", "TEST-001"]) {
      expect(item(id), id).not.toBeNull();
    }
    expect(item("REQ-001")!.contains(item("AC-001"))).toBe(true);
    expect(item("AC-001")!.contains(item("TEST-001"))).toBe(true);

    // Complete text, not the truncated single-line summaries used in the left-hand tree.
    expect(subtree.textContent).toContain("The system shall export requirements as Markdown.");
    expect(subtree.textContent).toContain("Given exported Markdown, when viewed, then headings are preserved.");
    expect(subtree.textContent).toContain("exports requirements as markdown");
    expect(subtree.textContent).toContain("tests/export.test.ts");
    expect(item("AC-002")!.querySelector('[data-test-status="no_tests"]')).not.toBeNull();

    // Presented as a document: headings show the level, and there are no tree-style lists.
    expect(subtree.querySelectorAll("ul, ol, li")).toHaveLength(0);
    expect(item("REQ-001")!.querySelector(":scope > h4")?.textContent).toContain("REQ-001");
    selectInTree("CAP-001");
    const capabilityContents = within(detailsPanel()).getByRole("region", { name: "Contents of CAP-001" });
    expect(capabilityContents.querySelector('[data-entity-id="FEAT-001"] > h4')?.textContent).toContain("Export to Markdown");
    expect(capabilityContents.querySelector('[data-entity-id="REQ-001"] > h5')?.textContent).toContain("REQ-001");
  });

  it("does not indent the document in the details panel [TEST-059]", async () => {
    const styles = await readFile(path.resolve(import.meta.dirname, "../src/client/styles.css"), "utf8");
    const documentRules = [...styles.matchAll(/([^{}]*\.pf-doc[^{}]*)\{([^}]*)\}/g)];
    expect(documentRules.length).toBeGreaterThan(0);
    for (const [, selector, body] of documentRules) {
      expect(body, selector.trim()).not.toMatch(/(margin|padding|border)-left|text-indent/);
    }
  });

  it("keeps links at the size and line height of their surrounding text", async () => {
    const styles = await readFile(path.resolve(import.meta.dirname, "../src/client/styles.css"), "utf8");
    const linkRules = [...styles.matchAll(/([^{}]*\.(?:pf-link|pf-doc__id)[^{}]*)\{([^}]*)\}/g)];
    expect(linkRules.length).toBeGreaterThan(0);
    for (const [, selector, body] of linkRules) {
      for (const [, property, value] of body.matchAll(/(font-size|line-height)\s*:\s*([^;]+);/g)) {
        expect(value.trim(), `${selector.trim()} ${property}`).toBe("inherit");
      }
    }
  });

  it("selects a descendant when it is chosen in the tree below the selected entity [TEST-051]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);

    selectInTree("CAP-001");
    const subtree = within(detailsPanel()).getByRole("region", { name: "Contents of CAP-001" });
    fireEvent.click(within(subtree).getByRole("button", { name: "AC-001" }));

    const heading = within(detailsPanel()).getByRole("heading", { level: 2 });
    expect(heading.textContent).toContain("AC-001");
    expect(treeItem("AC-001").querySelector('[aria-current="true"]')).not.toBeNull();
  });

  it("explains status and untested labels with tooltips on hover and focus [TEST-052]", async () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    expandInTree("FEAT-001");

    const describedBy = (badgeText: string, row: Element) => {
      const badge = within(row as HTMLElement).getByText(badgeText);
      const trigger = badge.closest<HTMLElement>(".pf-tooltip__trigger");
      expect(trigger, `${badgeText} has a tooltip trigger`).not.toBeNull();
      expect(trigger!.tabIndex).toBe(0);
      const tooltip = document.getElementById(trigger!.getAttribute("aria-describedby")!);
      expect(tooltip?.getAttribute("role")).toBe("tooltip");
      trigger!.focus();
      expect(document.activeElement).toBe(trigger);
      return tooltip!.textContent;
    };

    const capabilityRow = treeItem("CAP-001").querySelector(":scope > .pf-tree__row")!;
    const featureRow = treeItem("FEAT-001").querySelector(":scope > .pf-tree__row")!;
    const untestedRow = treeItem("AC-002").querySelector(":scope > .pf-tree__row")!;
    expect(describedBy("Shaping", capabilityRow)).toBe("Fixture meaning of shaping: boundaries still being worked out.");
    expect(describedBy("In delivery", featureRow)).toBe("Fixture meaning of in delivery: being built.");
    expect(describedBy("No tests", untestedRow)).toBe(UNTESTED_DESCRIPTION);

    // Tooltips are shown by CSS on hover and on keyboard focus.
    const styles = await readFile(path.resolve(import.meta.dirname, "../src/client/styles.css"), "utf8");
    expect(styles).toContain(".pf-tooltip:hover > .pf-tooltip__content");
    expect(styles).toContain(".pf-tooltip:focus-within > .pf-tooltip__content");
  });

  it("displays every label in sentence case [TEST-053]", () => {
    const projection = createProjectionFixture();
    projection.capabilities.push({
      ...projection.capabilities[0],
      id: "CAP-002",
      name: "Import documents",
      status: "active",
      statusReason: null,
      features: [],
    });
    render(<ProductModelView projection={projection} />);
    selectInTree("FEAT-001");

    // The default Active status is shown too, not hidden.
    const activeRow = treeItem("CAP-002").querySelector(":scope > .pf-tree__row")!;
    expect(within(activeRow as HTMLElement).getByText("Active")).toBeTruthy();

    const labels = [...document.querySelectorAll(".pf-badge")].map((badge) => badge.textContent ?? "");
    expect(labels).toEqual(expect.arrayContaining(["Active", "Shaping", "In delivery", "No tests", "Never run"]));
    for (const label of labels) {
      expect(label, label).toMatch(/^[A-Z][a-z]*( [a-z]+)*$/);
    }
  });

  it("lists the selected entity's changelog newest first with event id, time, actor and change [TEST-055]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);

    selectInTree("FEAT-001");

    const changelog = within(detailsPanel()).getByRole("region", { name: "Changelog" });
    const entries = [...changelog.querySelectorAll<HTMLElement>(".pf-changelog__entry")];
    expect(entries.map((entry) => entry.dataset.eventId)).toEqual([
      "EVT-20260601-0009",
      "EVT-20260601-0004",
      "EVT-20260601-0003",
    ]);

    const newest = entries[0];
    expect(newest.textContent).toContain("2026-06-01 10:09 UTC");
    expect(newest.querySelector("time")?.getAttribute("datetime")).toBe("2026-06-01T10:09:00.000Z");
    expect(newest.textContent).toContain("EVT-20260601-0009");
    expect(newest.textContent).toContain("agent: fixture_author");
    expect(newest.textContent).toContain("Status changed to In delivery");
    expect(newest.textContent).toContain("Implementation started.");
  });

  it("opens the navigation tree with capabilities expanded and features collapsed [TEST-060]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);

    const capabilityToggle = screen.getByRole("button", { name: "Collapse CAP-001" });
    expect(capabilityToggle.getAttribute("aria-expanded")).toBe("true");
    expect(treeItem("FEAT-001")).toBeTruthy();

    const featureToggle = screen.getByRole("button", { name: "Expand FEAT-001" });
    expect(featureToggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('.pf-review__tree [data-entity-id="REQ-001"]')).toBeNull();

    expandInTree("FEAT-001");
    expect(treeItem("REQ-001")).toBeTruthy();
    expect(treeItem("TEST-001")).toBeTruthy();
  });

  it("reveals a selected entity hidden in a collapsed part of the navigation tree [TEST-061]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    expect(document.querySelector('.pf-review__tree [data-entity-id="TEST-001"]')).toBeNull();

    // Select TEST-001 from the details panel while FEAT-001 is collapsed in the tree.
    selectInTree("FEAT-001");
    const contents = within(detailsPanel()).getByRole("region", { name: "Contents of FEAT-001" });
    fireEvent.click(within(contents).getByRole("button", { name: "TEST-001" }));

    const testRow = treeItem("TEST-001").querySelector(":scope > .pf-tree__row")!;
    expect(testRow.querySelector('[aria-current="true"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Collapse FEAT-001" })).toBeTruthy();
  });

  it("does not show an events count in the summary", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);

    const summary = screen.getByLabelText("Projection summary");
    expect(within(summary).queryByText("Events")).toBeNull();
    expect(within(summary).getByText("Capabilities")).toBeTruthy();
  });
});

describe("the details panel", () => {
  it("scrolls back to the top when another entity is selected [TEST-486]", () => {
    render(<ProductModelView projection={createProjectionFixture()} />);
    const tree = screen.getByRole("navigation", { name: "Product model" });
    const labels = tree.querySelectorAll<HTMLButtonElement>(".pf-tree__label");
    const details = screen.getByRole("region", { name: "Entity details" });

    fireEvent.click(labels[0]);
    details.scrollTop = 500;
    fireEvent.click(labels[1]);
    expect(details.querySelector(".pf-details__id")!.textContent).toBe(labels[1].querySelector(".pf-tree__id")!.textContent);
    expect(details.scrollTop).toBe(0);
  });
});