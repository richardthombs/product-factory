import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addDeliverableCriterion, createDeliverable } from "../../product-tools/src/commands/deliverables.js";
import { addWorkPackageLink, changeWorkPackage, createWorkPackage } from "../../product-tools/src/commands/workPackages.js";
import { startReviewServer, type ReviewServer } from "../src/server/reviewServer.js";
import { callTool, connectClient, createMcpFixture, toolError, type McpFixture } from "./helpers/mcpFixture.js";
import { setDeliverableStatus } from "../../product-tools/src/commands/deliverableStatus.js";
import { deliverWorkPackage } from "../../product-tools/src/commands/deliverWorkPackage.js";

type Change = { event_type: string; summary: string };
type Detail = {
  id: string;
  type: string;
  name: string | null;
  description: string | null;
  parent_ids: string[];
  child_ids: string[];
  test_status: unknown;
  changes: Change[];
  work_package: Record<string, unknown> | null;
  deliverable: Record<string, unknown> | null;
};
type Page = { entities: Array<{ id: string; type: string }>; next_cursor: string | null };

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/**
 * The MCP fixture, planned: WP-001 "Exports" (medium) holds DEL-001, criteria,
 * with AC-001; WP-002 "Imports" depends on and refers to WP-001, and holds
 * DEL-002, a task, and DEL-003, criteria, with AC-003.
 */
async function plannedFixture(): Promise<McpFixture> {
  const fixture = await createMcpFixture();
  const folders = { eventsRoot: fixture.eventsRoot, modelRoot: fixture.modelRoot };
  let minute = 0;
  const at = () => `2026-06-01T10:${String(minute++).padStart(2, "0")}:00.000Z`;
  await createWorkPackage({ ...folders, name: "Exports", brief: "Build exporting.", occurredAt: at() });
  await changeWorkPackage({ ...folders, workPackageId: "WP-001", size: "medium", occurredAt: at() });
  await createWorkPackage({ ...folders, name: "Imports", brief: "Build importing.", occurredAt: at() });
  await addWorkPackageLink("dependency", { ...folders, workPackageId: "WP-002", linkedWorkPackageId: "WP-001", occurredAt: at() });
  await addWorkPackageLink("context", { ...folders, workPackageId: "WP-002", linkedWorkPackageId: "WP-001", occurredAt: at() });
  await createDeliverable({ ...folders, workPackageId: "WP-001", kind: "criteria", name: "Export criteria", description: "Exporting reports.", occurredAt: at() });
  await createDeliverable({ ...folders, workPackageId: "WP-002", kind: "task", name: "Docs", description: "Describe importing.", doneWhen: "The README describes importing.", occurredAt: at() });
  await createDeliverable({ ...folders, workPackageId: "WP-002", kind: "criteria", name: "Import criteria", description: "Importing reports.", occurredAt: at() });
  await addDeliverableCriterion({ ...folders, deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", occurredAt: at() });
  await addDeliverableCriterion({ ...folders, deliverableId: "DEL-003", acceptanceCriterionId: "AC-003", occurredAt: at() });
  return fixture;
}

describe("work packages and deliverables through MCP", () => {
  let fixture: McpFixture;
  let server: ReviewServer;
  beforeAll(async () => {
    fixture = await plannedFixture();
    server = await startReviewServer({ eventsRoot: fixture.eventsRoot, testEventsDir: fixture.testEventsDir, port: 0, serveUi: false, liveUpdates: false });
  });
  afterAll(async () => {
    await server?.close();
    await fixture?.remove();
  });

  async function client() {
    const connected = await connectClient(server.mcpUrl);
    cleanups.push(() => connected.close());
    return connected;
  }

  it("returns a work package and a deliverable with their contents and every change, newest first [TEST-411]", async () => {
    const mcp = await client();

    const workPackage = await callTool<Detail>(mcp, "get_entity", { id: "WP-002" });
    expect(workPackage).toMatchObject({
      id: "WP-002",
      type: "work_package",
      name: "Imports",
      description: "Build importing.",
      parent_ids: [],
      child_ids: ["DEL-002", "DEL-003"],
      test_status: expect.objectContaining({ coverage: "covered" }),
      work_package: { size: null, evidence: null, depends_on: ["WP-001"], context: ["WP-001"], out_of_date: false },
      deliverable: null,
    });
    expect(workPackage.changes.map((change) => change.event_type)).toEqual(["DeliverableAdded", "DeliverableAdded", "WorkPackageContextAdded", "WorkPackageDependencyAdded", "WorkPackageAdded"]);
    expect(workPackage.changes.map((change) => change.summary).slice(0, 3)).toEqual(["Deliverable DEL-003 added", "Deliverable DEL-002 added", "Refers to WP-001 for context"]);

    const deliverable = await callTool<Detail>(mcp, "get_entity", { id: "del-003" });
    expect(deliverable).toMatchObject({
      id: "DEL-003",
      type: "deliverable",
      name: "Import criteria",
      description: "Importing reports.",
      parent_ids: ["WP-002"],
      child_ids: [],
      work_package: null,
      deliverable: {
        kind: "criteria",
        done_when: null,
        out_of_date: false,
        criteria: [
          {
            acceptance_criterion_id: "AC-003",
            change: "unknown",
            out_of_date: false,
            starting: { source: "unknown", base_branch: null, commit: null, criterion: null },
            target: { revision: 2, text: "Given a file, when imported, then a report is created.", deprecated_reason: null },
          },
        ],
      },
    });
    expect(deliverable.changes.map((change) => change.summary)).toEqual(["Acceptance criterion AC-003 added", "Deliverable added"]);

    const task = await callTool<Detail>(mcp, "get_entity", { id: "DEL-002" });
    expect(task.deliverable).toMatchObject({ kind: "task", done_when: "The README describes importing.", criteria: [] });
  });

  it("lists work packages and deliverables in id order, a page at a time [TEST-412]", async () => {
    const mcp = await client();
    const all = async (args: Record<string, unknown>) => {
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await callTool<Page>(mcp, "list_entities", { ...args, limit: 1, ...(cursor ? { cursor } : {}) });
        expect(page.entities.length).toBeLessThanOrEqual(1);
        ids.push(...page.entities.map((entity) => entity.id));
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      return ids;
    };

    expect(await all({ type: "work_package" })).toEqual(["WP-001", "WP-002"]);
    expect(await all({ type: "deliverable" })).toEqual(["DEL-001", "DEL-002", "DEL-003"]);
    expect(await all({ type: "deliverable", beneath: "WP-002" })).toEqual(["DEL-002", "DEL-003"]);
  });

  it("leaves work packages and deliverables out of search, which covers the product model", async () => {
    const mcp = await client();
    const found = await callTool<{ results: Array<{ id: string }> }>(mcp, "search", { query: "import" });
    expect(found.results.map((result) => result.id)).not.toEqual(expect.arrayContaining(["WP-002"]));
    expect(found.results.length).toBeGreaterThan(0);
  });
});

describe("statuses and evidence through MCP", () => {
  let fixture: McpFixture;
  let server: ReviewServer;
  const commit = "b".repeat(40);
  beforeAll(async () => {
    // The planned fixture, with DEL-001 done, on TEST-001's local passes, and WP-001 delivered.
    fixture = await plannedFixture();
    const options = { eventsRoot: fixture.eventsRoot, modelRoot: fixture.modelRoot, testEventsDir: fixture.testEventsDir, platform: "linux", commit };
    await setDeliverableStatus({ ...options, deliverableId: "DEL-001", status: "done", occurredAt: "2026-06-01T11:00:00.000Z" });
    await deliverWorkPackage({ ...options, workPackageId: "WP-001", occurredAt: "2026-06-01T11:01:00.000Z" });
    await setDeliverableStatus({ ...options, deliverableId: "DEL-002", status: "in-progress", reason: "Half written.", occurredAt: "2026-06-01T11:02:00.000Z" });
    server = await startReviewServer({ eventsRoot: fixture.eventsRoot, testEventsDir: fixture.testEventsDir, port: 0, serveUi: false, liveUpdates: false });
  });
  afterAll(async () => {
    await server?.close();
    await fixture?.remove();
  });

  it("returns statuses, evidence and test statuses, and lists work packages and deliverables by status [TEST-469]", async () => {
    const mcp = await connectClient(server.mcpUrl);
    cleanups.push(() => mcp.close());
    type Evidence = { commit: string | null; runs: Array<{ run_id: string; source: string; platform: string | null; dirty: boolean }> };
    type WithStatus = Detail & { status: string | null; status_reason: string | null; test_status: { coverage: string; platforms: Array<{ platform: string; status: string }> } };

    const workPackage = await callTool<WithStatus>(mcp, "get_entity", { id: "WP-001" });
    expect(workPackage.status).toBe("delivered");
    const delivered = workPackage.work_package!.evidence as Evidence;
    expect(delivered.commit).toBe(commit);
    expect(delivered.runs).toEqual([expect.objectContaining({ run_id: expect.stringMatching(/^run-/), source: "local", dirty: false })]);
    expect(workPackage.test_status.platforms.map((entry) => [entry.platform, entry.status])).toEqual([["linux", "all_passed"], ["windows", "all_passed"]]);

    const done = await callTool<WithStatus>(mcp, "get_entity", { id: "DEL-001" });
    expect(done).toMatchObject({ status: "done", status_reason: null, test_status: { coverage: "covered" } });
    expect((done.deliverable!.evidence as Evidence).commit).toBe(commit);
    const inProgress = await callTool<WithStatus>(mcp, "get_entity", { id: "DEL-002" });
    expect(inProgress).toMatchObject({ status: "in_progress", status_reason: "Half written.", test_status: { coverage: "no_tests" } });
    expect(inProgress.deliverable!.evidence).toBeNull();

    const ids = async (type: string, status: string) => (await callTool<Page>(mcp, "list_entities", { type, status })).entities.map((entity) => entity.id);
    expect(await ids("work_package", "delivered")).toEqual(["WP-001"]);
    expect(await ids("work_package", "in_progress")).toEqual(["WP-002"]);
    expect(await ids("deliverable", "done")).toEqual(["DEL-001"]);
    expect(await ids("deliverable", "not_started")).toEqual(["DEL-003"]);
    expect(await toolError(mcp, "list_entities", { type: "deliverable", status: "delivered" })).toContain("A deliverable cannot have status delivered. Use one of: not_started, in_progress, done.");
  });
});