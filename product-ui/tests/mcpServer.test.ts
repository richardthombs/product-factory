import http from "node:http";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { listFilesRecursive } from "../../product-tools/src/util/fs.js";
import { createMcpEndpoint } from "../src/server/mcp/mcpEndpoint.js";
import { extractOf } from "../src/server/mcp/searchTool.js";
import { createProjectionStore } from "../src/server/projectionStore.js";
import { startReviewServer, type ReviewServer, type ReviewServerOptions } from "../src/server/reviewServer.js";
import { callTool, connectClient, createMcpFixture, toolError, type McpFixture } from "./helpers/mcpFixture.js";
import { createScaleRepository } from "./helpers/scaleRepository.js";

type Summary = { id: string; type: string; deprecated: boolean };
type Page = { entities: Summary[]; next_cursor: string | null };

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function serve(fixture: McpFixture, options: Partial<ReviewServerOptions> = {}): Promise<ReviewServer> {
  const server = await startReviewServer({ eventsRoot: fixture.eventsRoot, testEventsDir: fixture.testEventsDir, port: 0, serveUi: false, liveUpdates: false, ...options });
  cleanups.push(() => server.close());
  return server;
}

/** A tools/list request as JSON-RPC, as a client would send it. */
const TOOLS_LIST = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
const GET_ENTITY = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_entity", arguments: { id: "FEAT-001" } } });

/** Sends a raw request with whatever headers are given, including Host, which fetch does not allow. */
function rawRequest(url: string, options: { method: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method: options.method, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...options.headers } }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body }));
    });
    request.on("error", reject);
    request.end(options.body);
  });
}

describe("the MCP endpoint", () => {
  let fixture: McpFixture;
  beforeAll(async () => {
    fixture = await createMcpFixture();
  });
  afterAll(async () => {
    await fixture?.remove();
  });

  it("initialises and lists its tools for older and current clients, without giving a session id [TEST-360]", async () => {
    const server = await serve(fixture);
    for (const mode of ["legacy", "auto"] as const) {
      const client = await connectClient(server.mcpUrl, mode);
      cleanups.push(() => client.close());
      expect(client.getProtocolEra()).toBe(mode === "legacy" ? "legacy" : "modern");
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["get_entity", "list_entities"]));
    }
    const initialize = await rawRequest(server.mcpUrl, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } } }),
    });
    expect(initialize.status).toBe(200);
    expect(initialize.body).toContain('"serverInfo"');
    expect(initialize.headers["mcp-session-id"]).toBeUndefined();
    const listed = await rawRequest(server.mcpUrl, { method: "POST", body: TOOLS_LIST });
    expect(listed.status).toBe(200);
    expect(listed.headers["mcp-session-id"]).toBeUndefined();
  });

  it("refuses GET with status 405 [TEST-361]", async () => {
    const server = await serve(fixture);
    const response = await fetch(server.mcpUrl);
    expect(response.status).toBe(405);
  });

  it("refuses a request whose Host header names another host, without running a tool [TEST-362]", async () => {
    let builds = 0;
    const server = await serve(fixture, { projectionHooks: { onBuild: () => builds++ } });
    const response = await rawRequest(server.mcpUrl, { method: "POST", headers: { host: `evil.example:${server.port}` }, body: GET_ENTITY });
    expect(response.status).toBe(403);
    expect(builds).toBe(0);
    // The same request with the server's own address is answered.
    const allowed = await rawRequest(server.mcpUrl, { method: "POST", body: GET_ENTITY });
    expect(allowed.status).toBe(200);
    expect(builds).toBe(1);
  });

  it("refuses a request whose Origin header names another site, without running a tool [TEST-363]", async () => {
    let builds = 0;
    const server = await serve(fixture, { projectionHooks: { onBuild: () => builds++ } });
    const refused = await rawRequest(server.mcpUrl, { method: "POST", headers: { origin: "http://evil.example" }, body: GET_ENTITY });
    expect(refused.status).toBe(403);
    expect(builds).toBe(0);
    const withoutOrigin = await rawRequest(server.mcpUrl, { method: "POST", body: GET_ENTITY });
    expect(withoutOrigin.status).toBe(200);
    expect(withoutOrigin.body).toContain("FEAT-001");
  });

  it("offers only query and search tools when listening on an address other than loopback [TEST-364]", async () => {
    // Configured as a server listening on 192.0.2.10 would be. Opening a port on such an
    // address in a test could prompt a firewall, so requests are given to the endpoint directly.
    const store = createProjectionStore({ eventsRoot: fixture.eventsRoot, testEventsDir: fixture.testEventsDir, watch: false });
    const endpoint = createMcpEndpoint({ store, host: "192.0.2.10", eventsRoot: fixture.eventsRoot, modelRoot: fixture.modelRoot });
    cleanups.push(async () => {
      await endpoint.close();
      store.close();
    });
    expect(endpoint.changesAllowed).toBe(false);
    const before = await listFilesRecursive(fixture.eventsRoot);

    const client = await connectClient({ url: "http://192.0.2.10/mcp", fetch: endpoint.fetch });
    cleanups.push(() => client.close());
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["get_entity", "list_entities", "list_todos", "search"]);
    // Depending on the protocol version, an unknown tool is a protocol error or an error result; either way it is refused.
    const refusal = await client.callTool({ name: "create_feature", arguments: { capability: "CAP-001", name: "Sneaky", description: "Added remotely." } }).then(
      (result) => (result.isError ? JSON.stringify(result.content) : "not refused"),
      (error: unknown) => String(error),
    );
    expect(refusal).toContain("create_feature");
    expect(refusal).not.toBe("not refused");
    expect(await listFilesRecursive(fixture.eventsRoot)).toEqual(before);

    // A loopback server offers the change tools as well.
    const local = createMcpEndpoint({ store, host: "127.0.0.1", eventsRoot: fixture.eventsRoot, modelRoot: fixture.modelRoot });
    cleanups.push(() => local.close());
    expect(local.changesAllowed).toBe(true);
    const localClient = await connectClient({ url: "http://127.0.0.1/mcp", fetch: local.fetch });
    cleanups.push(() => localClient.close());
    expect((await localClient.listTools()).tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["get_entity", "create_feature", "move_test"]));
  });
});

describe("get_entity", () => {
  let fixture: McpFixture;
  let url: string;
  beforeAll(async () => {
    fixture = await createMcpFixture();
    const server = await startReviewServer({ eventsRoot: fixture.eventsRoot, testEventsDir: fixture.testEventsDir, port: 0, serveUi: false, liveUpdates: false });
    url = server.mcpUrl;
    return async () => {
      await server.close();
      await fixture.remove();
    };
  });

  it("returns an entity of each type with its context, status, test status and changes [TEST-365]", async () => {
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    const get = (id: string) => callTool<Record<string, unknown>>(client, "get_entity", { id });

    const product = await get("PROD-001");
    expect(product).toMatchObject({ id: "PROD-001", type: "product", name: "Product", description: "A product.", text: null, parent_ids: [], child_ids: ["CAP-001", "CAP-002"], status: null });

    const capability = await get("CAP-001");
    expect(capability).toMatchObject({ type: "capability", name: "First capability", parent_ids: ["PROD-001"], child_ids: ["FEAT-001", "FEAT-002"], status: "active" });

    const feature = await get("FEAT-002");
    expect(feature).toMatchObject({
      type: "feature",
      name: "Import reports",
      description: "Import reports feature.",
      parent_ids: ["PROD-001", "CAP-001"],
      child_ids: ["REQ-002"],
      status: "in_delivery",
      status_reason: "Being built.",
      deprecated: false,
    });
    const changes = feature.changes as Array<{ event_type: string; summary: string }>;
    expect(changes[0]).toMatchObject({ event_type: "FeatureStatusChanged" });
    expect(changes.at(-1)).toMatchObject({ event_type: "FeatureAdded" });

    const requirement = await get("REQ-001");
    expect(requirement).toMatchObject({ type: "requirement", name: null, description: "The system shall export reports.", parent_ids: ["PROD-001", "CAP-001", "FEAT-001"], child_ids: ["AC-001", "AC-002"], status: null });
    expect(requirement.test_status).toMatchObject({
      coverage: "covered",
      platforms: [
        { platform: "linux", status: "some_passed", total: 2, passed: 1, failed: 1 },
        { platform: "windows", status: "all_passed", total: 2, passed: 2 },
      ],
    });

    const criterion = await get("AC-002");
    expect(criterion).toMatchObject({ type: "acceptance_criterion", text: "Given no report, when exported, then nothing is written.", description: null, child_ids: ["TEST-002"] });

    const test = await get("TEST-003");
    expect(test).toMatchObject({ type: "test", description: "Import a report.", parent_ids: ["PROD-001", "CAP-001", "FEAT-002", "REQ-002", "AC-003"], child_ids: [] });
    expect(test.test_status).toMatchObject({ coverage: "covered", never_run: true, platforms: [] });
    expect(test.changes).toEqual([expect.objectContaining({ event_type: "TestCreated" })]);
  });

  it("says when an id does not exist [TEST-366]", async () => {
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    expect(await toolError(client, "get_entity", { id: "FEAT-999" })).toBe("FEAT-999 does not exist.");
  });

  it("returns a deprecated entity marked as deprecated, with its reason [TEST-367]", async () => {
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    expect(await callTool(client, "get_entity", { id: "REQ-004" })).toMatchObject({ deprecated: true, deprecated_reason: "Nobody prints any more.", deprecated_by: "REQ-004" });
    // Beneath a deprecated requirement, an acceptance criterion is deprecated too.
    expect(await callTool(client, "get_entity", { id: "AC-005" })).toMatchObject({ deprecated: true, deprecated_reason: "Nobody prints any more.", deprecated_by: "REQ-004" });
    expect(await callTool(client, "get_entity", { id: "AC-001" })).toMatchObject({ deprecated: false, deprecated_reason: null, deprecated_by: null });
  });
});

describe("list_entities", () => {
  let fixture: McpFixture;
  let url: string;
  beforeAll(async () => {
    fixture = await createMcpFixture();
    const server = await startReviewServer({ eventsRoot: fixture.eventsRoot, testEventsDir: fixture.testEventsDir, port: 0, serveUi: false, liveUpdates: false });
    url = server.mcpUrl;
    return async () => {
      await server.close();
      await fixture.remove();
    };
  });

  async function ids(args: Record<string, unknown>): Promise<string[]> {
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    return (await callTool<Page>(client, "list_entities", args)).entities.map((entity) => entity.id);
  }

  it("lists exactly the entities of a type beneath a given entity, in id order [TEST-368]", async () => {
    expect(await ids({ type: "requirement", beneath: "FEAT-001", include_deprecated: true })).toEqual(["REQ-001", "REQ-004"]);
    expect(await ids({ type: "acceptance_criterion", beneath: "CAP-001" })).toEqual(["AC-001", "AC-002", "AC-003", "AC-006"]);
    expect(await ids({ type: "test", beneath: "PROD-001" })).toEqual(["TEST-001", "TEST-002", "TEST-003"]);
    expect(await ids({ type: "feature", beneath: "CAP-002" })).toEqual(["FEAT-003"]);
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    expect(await toolError(client, "list_entities", { type: "feature", beneath: "REQ-001" })).toBe("There are no feature entities beneath REQ-001, which is a requirement.");
    expect(await toolError(client, "list_entities", { type: "feature", beneath: "CAP-404" })).toBe("CAP-404 does not exist.");
  });

  it("lists only entities with a given recorded status or test status [TEST-369]", async () => {
    expect(await ids({ type: "feature", status: "in_delivery" })).toEqual(["FEAT-002"]);
    expect(await ids({ type: "acceptance_criterion", test_status: "no_tests" })).toEqual(["AC-004", "AC-006"]);
    expect(await ids({ type: "requirement", test_status: "partial_coverage" })).toEqual(["REQ-002"]);
    expect(await ids({ type: "acceptance_criterion", test_status: "never_run" })).toEqual(["AC-003"]);
    expect(await ids({ type: "acceptance_criterion", test_status: "never_run", platform: "linux" })).toEqual(["AC-003"]);
    // Without a platform, a platform status may hold on any platform.
    expect(await ids({ type: "acceptance_criterion", test_status: "all_passed" })).toEqual(["AC-001", "AC-002"]);
    expect(await ids({ type: "acceptance_criterion", test_status: "all_passed", platform: "linux" })).toEqual(["AC-001"]);
    expect(await ids({ type: "acceptance_criterion", test_status: "none_passed", platform: "linux" })).toEqual(["AC-002"]);
    expect(await ids({ type: "acceptance_criterion", test_status: "none_passed", platform: "windows" })).toEqual([]);
    expect(await ids({ type: "requirement", test_status: "some_passed" })).toEqual(["REQ-001"]);
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    expect(await toolError(client, "list_entities", { type: "requirement", status: "active" })).toContain("Only capabilities, features, work packages and deliverables have a status, so status cannot be used to list requirement entities.");
  });

  it("leaves out deprecated entities unless include_deprecated is true [TEST-370]", async () => {
    expect(await ids({ type: "requirement" })).toEqual(["REQ-001", "REQ-002", "REQ-003"]);
    expect(await ids({ type: "requirement", include_deprecated: false })).toEqual(["REQ-001", "REQ-002", "REQ-003"]);
    expect(await ids({ type: "requirement", include_deprecated: true })).toEqual(["REQ-001", "REQ-002", "REQ-003", "REQ-004"]);
    expect(await ids({ type: "acceptance_criterion", beneath: "FEAT-001", include_deprecated: true })).toEqual(["AC-001", "AC-002", "AC-005"]);
  });

  it("returns every match exactly once when its cursors are followed [TEST-371]", async () => {
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await callTool<Page>(client, "list_entities", { type: "acceptance_criterion", include_deprecated: true, limit: 2, ...(cursor ? { cursor } : {}) });
      expect(page.entities.length).toBeLessThanOrEqual(2);
      seen.push(...page.entities.map((entity) => entity.id));
      cursor = page.next_cursor ?? undefined;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual(["AC-001", "AC-002", "AC-003", "AC-004", "AC-005", "AC-006"]);
  });
});

describe("the projection the review server keeps in memory", () => {
  it("reflects event files added, removed and changed without a notification, including by switching branch [TEST-372]", async () => {
    const fixture = await createMcpFixture();
    cleanups.push(() => fixture.remove());
    const server = await serve(fixture);
    const client = await connectClient(server.mcpUrl);
    cleanups.push(() => client.close());
    const capabilities = async () => (await callTool<Page>(client, "list_entities", { type: "capability" })).entities.map((entity) => entity.id);
    expect(await capabilities()).toEqual(["CAP-001", "CAP-002"]);

    // Added. The server is not receiving notifications.
    const added = await createCapability({ eventsRoot: fixture.eventsRoot, modelRoot: fixture.modelRoot, name: "Third capability", description: "Added.", occurredAt: "2026-06-03T09:00:00.000Z" });
    expect(await capabilities()).toEqual(["CAP-001", "CAP-002", "CAP-003"]);

    // Changed in place: the name in the event file is edited.
    const event = YAML.parse(await (await import("node:fs/promises")).readFile(added.file, "utf8"));
    event.payload.name = "Renamed capability";
    await writeFile(added.file, YAML.stringify(event), "utf8");
    await expect.poll(async () => (await callTool<{ name: string }>(client, "get_entity", { id: "CAP-003" })).name, { timeout: 5000 }).toBe("Renamed capability");

    // Removed.
    await rm(added.file);
    expect(await capabilities()).toEqual(["CAP-001", "CAP-002"]);

    // Switching to a branch whose events differ.
    await fixture.git("checkout", "--quiet", "-b", "other");
    await createCapability({ eventsRoot: fixture.eventsRoot, modelRoot: fixture.modelRoot, name: "Branch capability", description: "Only on the branch.", occurredAt: "2026-06-03T10:00:00.000Z" });
    await fixture.git("add", "product-events");
    await fixture.git("commit", "--quiet", "-m", "Branch capability");
    expect(await capabilities()).toEqual(["CAP-001", "CAP-002", "CAP-003"]);
    await fixture.git("checkout", "--quiet", "main");
    expect(await capabilities()).toEqual(["CAP-001", "CAP-002"]);
    await fixture.git("checkout", "--quiet", "other");
    expect(await capabilities()).toEqual(["CAP-001", "CAP-002", "CAP-003"]);
  });

  it("reads no file and does not rebuild when nothing changed since the last query [TEST-373]", async () => {
    const fixture = await createMcpFixture();
    cleanups.push(() => fixture.remove());
    let builds = 0;
    const read: string[] = [];
    const server = await serve(fixture, { projectionHooks: { onBuild: () => builds++, onFileRead: (file) => read.push(file) } });
    const client = await connectClient(server.mcpUrl);
    cleanups.push(() => client.close());

    await callTool(client, "get_entity", { id: "FEAT-001" });
    expect(builds).toBe(1);
    expect(read.some((file) => file.startsWith(fixture.eventsRoot))).toBe(true);
    expect(read.some((file) => file.startsWith(fixture.testEventsDir))).toBe(true);
    // Let any report of the first build's own reads arrive.
    await new Promise((resolve) => setTimeout(resolve, 300));
    read.length = 0;

    await callTool(client, "get_entity", { id: "REQ-001" });
    await callTool(client, "list_entities", { type: "test" });
    expect(builds).toBe(1);
    expect(read).toEqual([]);
  });

  it("answers within 200 ms when nothing changed, and within 2 seconds after a new event file, on 2,000 events [TEST-374]", async () => {
    const repository = await createScaleRepository({ events: 2000, commits: 25 });
    cleanups.push(() => rm(repository.root, { recursive: true, force: true }));
    const server = await startReviewServer({ eventsRoot: repository.eventsRoot, testEventsDir: repository.testEventsDir, port: 0, serveUi: false, liveUpdates: false });
    cleanups.push(() => server.close());
    const client = await connectClient(server.mcpUrl);
    cleanups.push(() => client.close());
    const timed = async (work: () => Promise<unknown>) => {
      const start = performance.now();
      await work();
      return performance.now() - start;
    };
    // The first query builds the projection.
    await callTool(client, "get_entity", { id: "FEAT-001" });
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(await timed(() => callTool(client, "get_entity", { id: "REQ-250" }))).toBeLessThan(200);
    expect(await timed(() => callTool(client, "list_entities", { type: "requirement", beneath: "CAP-002", limit: 100 }))).toBeLessThan(200);
    expect(await timed(() => callTool(client, "search", { query: "thing 25", limit: 100 }))).toBeLessThan(200);

    const id = "EVT-20260602-0001";
    await writeFile(
      path.join(repository.eventsRoot, "2026", "06", "01", `${id}-capability-added.yaml`),
      YAML.stringify({ id, type: "CapabilityAdded", occurred_at: "2026-06-02T00:00:00.000Z", actor: { type: "agent", id: "test" }, payload: { capability_id: "CAP-004", name: "New", description: "New." } }),
      "utf8",
    );
    let found: { id: string } | undefined;
    expect(await timed(async () => (found = await callTool<{ id: string }>(client, "get_entity", { id: "CAP-004" })))).toBeLessThan(2000);
    expect(found?.id).toBe("CAP-004");
  }, 120_000);
});

type SearchResult = { id: string; type: string; parent_ids: string[]; name: string | null; matched_in: string; extract: string };
type SearchOutput = { results: SearchResult[]; total_matches: number; more: boolean };

describe("search", () => {
  let fixture: McpFixture;
  let url: string;
  beforeAll(async () => {
    fixture = await createMcpFixture();
    const server = await startReviewServer({ eventsRoot: fixture.eventsRoot, testEventsDir: fixture.testEventsDir, port: 0, serveUi: false, liveUpdates: false });
    url = server.mcpUrl;
    return async () => {
      await server.close();
      await fixture.remove();
    };
  });

  async function search(args: Record<string, unknown>): Promise<SearchOutput> {
    const client = await connectClient(url);
    cleanups.push(() => client.close());
    return callTool<SearchOutput>(client, "search", args);
  }
  const ids = async (args: Record<string, unknown>) => (await search(args)).results.map((result) => result.id);

  it("finds an entity whose text has the query's words in another order and case [TEST-375]", async () => {
    // AC-001: "Given a report, when exported, then a file is written."
    expect(await ids({ query: "WRITTEN File given" })).toEqual(["AC-001"]);
  });

  it("finds only entities that contain every word of the query [TEST-376]", async () => {
    // AC-006 says "broken file"; AC-003 says "file" but not "broken".
    expect(await ids({ query: "broken file" })).toEqual(["AC-006"]);
    expect(await ids({ query: "file" })).toEqual(expect.arrayContaining(["AC-001", "AC-003", "AC-006"]));
  });

  it("finds only entities of the types given [TEST-377]", async () => {
    expect(await ids({ query: "export", types: ["requirement", "test"] })).toEqual(["REQ-001", "TEST-001", "TEST-002"]);
    expect(await ids({ query: "export" })).toEqual(["FEAT-001", "REQ-001", "AC-001", "AC-002", "TEST-001", "TEST-002"]);
  });

  it("lists entities matched by name first, with an extract showing the matching text [TEST-378]", async () => {
    const found = await search({ query: "import" });
    expect(found.results.map((result) => result.id)).toEqual(["FEAT-002", "REQ-002", "AC-003", "AC-006", "TEST-003"]);
    expect(found.results[0]).toMatchObject({ type: "feature", name: "Import reports", matched_in: "name", extract: "**Import** reports", parent_ids: ["PROD-001", "CAP-001"] });
    expect(found.results[1]).toMatchObject({ matched_in: "description", extract: "The system shall **import** reports." });
    expect(found.results[2]).toMatchObject({ matched_in: "text", extract: "Given a file, when **import**ed, then a report is created." });
    // A long text is shortened around the first match.
    const long = `${"lead ".repeat(40)}the needle is here${" tail".repeat(40)}`;
    const extract = extractOf(long, ["needle"]);
    expect(extract).toContain("**needle**");
    expect(extract.startsWith("…") && extract.endsWith("…")).toBe(true);
    expect(extract.length).toBeLessThan(160);
  });

  it("leaves out deprecated entities unless include_deprecated is true [TEST-379]", async () => {
    // REQ-004, about printing, is deprecated, and so is AC-005 beneath it.
    expect(await ids({ query: "print" })).toEqual([]);
    expect(await ids({ query: "print", include_deprecated: true })).toEqual(["REQ-004", "AC-005"]);
  });

  it("returns at most the number of results asked for, saying when more were left out [TEST-380]", async () => {
    const all = await search({ query: "report" });
    expect(all.more).toBe(false);
    expect(all.total_matches).toBe(all.results.length);
    expect(all.total_matches).toBeGreaterThan(3);
    const limited = await search({ query: "report", limit: 3 });
    expect(limited.results.map((result) => result.id)).toEqual(all.results.slice(0, 3).map((result) => result.id));
    expect(limited).toMatchObject({ total_matches: all.total_matches, more: true });
  });
});
