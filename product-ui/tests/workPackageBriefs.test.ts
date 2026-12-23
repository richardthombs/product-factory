import { describe, expect, it } from "vitest";
import { replayEvents } from "../../product-tools/src/projection/replay.js";
import type { ProductEvent } from "../../product-tools/src/schemas/events.js";
import type { LoadedEvent } from "../../product-tools/src/validation/types.js";
import { buildProjectionViewModel } from "../src/server/buildProjectionViewModel.js";

function loaded(id: string, minute: number, type: ProductEvent["type"], payload: Record<string, unknown>): LoadedEvent {
  return {
    path: `${id}.yaml`,
    event: { id, type, occurred_at: `2026-06-01T10:${String(minute).padStart(2, "0")}:00.000Z`, actor: { type: "agent", id: "test" }, payload } as ProductEvent,
  };
}

function briefHtmlFor(brief: string): string {
  const events = [
    loaded("EVT-20260601-0001", 0, "ProductCreated", { product_id: "PROD-001", name: "Example", description: "Example product." }),
    loaded("EVT-20260601-0002", 1, "WorkPackageAdded", { work_package_id: "WP-001", name: "Briefed", brief }),
  ];
  return buildProjectionViewModel(replayEvents(events), events).workPackages![0].briefHtml;
}

describe("work package briefs in the view model", () => {
  it("turns a brief's Markdown into HTML", () => {
    expect(briefHtmlFor("## Design\n\n- one\n- **two**\n\nSee `brief`.")).toBe(
      "<h2>Design</h2>\n<ul>\n<li>one</li>\n<li><strong>two</strong></li>\n</ul>\n<p>See <code>brief</code>.</p>\n",
    );
  });

  it("shows HTML in a brief as text, with no script, event handler or javascript: link [TEST-424]", () => {
    const html = briefHtmlFor(
      [
        "<script>alert('script')</script>",
        "",
        '<img src="x" onerror="alert(\'image\')">',
        "",
        "[a link](javascript:alert('link')) and ![an image](javascript:alert('image'))",
      ].join("\n"),
    );

    expect(html).toContain("&lt;script&gt;alert('script')&lt;/script&gt;");
    expect(html).toContain("&lt;img src=&quot;x&quot; onerror=&quot;alert('image')&quot;&gt;");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<[a-z]+[^>]*\son[a-z]+=/i);
    expect(html).not.toMatch(/href="javascript:|src="javascript:/i);
  });
});
