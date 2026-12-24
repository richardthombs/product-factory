import { readFile } from "node:fs/promises";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { CHANGE_COMMANDS } from "../../product-tools/src/cli/changeCommands.js";
import { SUB_COMMAND_NAMES } from "../../product-tools/src/cli/product-factory.js";
import { listFilesRecursive } from "../../product-tools/src/util/fs.js";
import { validateEvents } from "../../product-tools/src/validation/validateEvents.js";
import { runCli, snapshotFiles } from "../../product-tools/tests/helpers/cli.js";
import { startReviewServer, type ReviewServer, type ReviewServerOptions } from "../src/server/reviewServer.js";
import { callTool, connectClient, createMcpFixture, toolError, type McpFixture } from "./helpers/mcpFixture.js";

const SLOW = 240_000;
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function fixture(): Promise<McpFixture> {
  const created = await createMcpFixture();
  cleanups.push(() => created.remove());
  return created;
}

async function serve(store: McpFixture, options: Partial<ReviewServerOptions> = {}): Promise<ReviewServer> {
  const server = await startReviewServer({ eventsRoot: store.eventsRoot, testEventsDir: store.testEventsDir, modelRoot: store.modelRoot, port: 0, serveUi: false, liveUpdates: false, ...options });
  cleanups.push(() => server.close());
  return server;
}

async function client(server: ReviewServer) {
  const connected = await connectClient(server.mcpUrl);
  cleanups.push(() => connected.close());
  return connected;
}

/** Runs a command from the sources on a store, as a person would. */
function runCommand(store: McpFixture, command: string, args: string[]) {
  return runCli(`product-tools/src/cli/${command}.ts`, [...args, "--events-root", store.eventsRoot, "--model-root", store.modelRoot], store.root);
}

/** Tool arguments as the matching command's options: { acceptance_criterion: "AC-1" } becomes --acceptance-criterion AC-1. */
function asOptions(args: Record<string, string | string[] | boolean>): string[] {
  return Object.entries(args).flatMap(([name, value]) => {
    const option = `--${name.replaceAll("_", "-")}`;
    return value === true ? [option] : Array.isArray(value) ? value.flatMap((item) => [option, item]) : value === false ? [] : [option, value];
  });
}

describe("MCP tools that change the product model", () => {
  it("are one for each create, change, move, deprecate, set-status, add, remove and update command, taking its options [TEST-381]", async () => {
    const store = await fixture();
    const server = await serve(store);
    const tools = new Map((await (await client(server)).listTools()).tools.map((tool) => [tool.name, tool]));

    // Todo commands change the todo list, not the product model; their tools are checked with the todo tools.
    const commands = SUB_COMMAND_NAMES.filter((name) => /^(create|change|move|deprecate|add|remove|update|deliver)-|^set-.+-status$/.test(name) && !/-todos?$/.test(name));
    expect(commands).toHaveLength(38);
    expect(CHANGE_COMMANDS.map((spec) => spec.name).sort()).toEqual([...commands].sort());
    for (const command of commands) {
      const tool = tools.get(command.replaceAll("-", "_"));
      expect(tool, command).toBeDefined();
      const spec = CHANGE_COMMANDS.find((candidate) => candidate.name === command)!;
      const options = spec.options.filter((option) => !option.commandLineOnly && !["events-root", "model-root", "actor-type"].includes(option.name));
      const schema = tool!.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
      expect(Object.keys(schema.properties ?? {}).sort(), command).toEqual(options.map((option) => option.name.replaceAll("-", "_")).sort());
      expect([...(schema.required ?? [])].sort(), command).toEqual(options.filter((option) => option.required).map((option) => option.name.replaceAll("-", "_")).sort());
      expect(Object.keys(schema.properties ?? {}), command).toEqual(expect.arrayContaining(["actor_id", "occurred_at"]));
    }
    expect(tools.has("init")).toBe(false);
    expect(tools.has("rebuild")).toBe(false);
  });

  it(
    "write the same events and rebuild product-model/ the same way as the matching commands, and give the new ids [TEST-382]",
    async () => {
      const throughMcp = await fixture();
      const throughCli = await fixture();
      expect(await snapshotFiles(throughMcp.eventsRoot)).toEqual(await snapshotFiles(throughCli.eventsRoot));
      const mcp = await client(await serve(throughMcp));

      const changes: Array<[string, Record<string, string | string[] | boolean>]> = [
        ["create-feature", { capability: "CAP-002", name: "Restore reports", description: "Restore reports feature.", actor_id: "tester" }],
        ["change-requirement", { requirement: "REQ-001", description: "The system shall export reports as files." }],
        ["move-test", { test: "TEST-002", acceptance_criterion: "AC-001" }],
        ["change-test", { test: "TEST-001", exclude_platform: ["windows", "macos"] }],
        ["change-test", { test: "TEST-001", no_excluded_platforms: true }],
        ["deprecate-acceptance-criterion", { acceptance_criterion: "AC-006", reason: "Covered by AC-003." }],
        ["set-capability-status", { capability: "CAP-002", status: "shaping", reason: "More to come." }],
      ];
      const results: Array<Record<string, unknown>> = [];
      for (const [index, [command, args]] of changes.entries()) {
        const occurredAt = `2026-06-05T09:0${index}:00.000Z`;
        results.push(await callTool(mcp, command.replaceAll("-", "_"), { ...args, occurred_at: occurredAt }));
        const run = await runCommand(throughCli, command, [...asOptions(args), "--occurred-at", occurredAt]);
        expect(run.code, `${command}: ${run.stderr}`).toBe(0);
      }

      expect(await snapshotFiles(throughMcp.eventsRoot)).toEqual(await snapshotFiles(throughCli.eventsRoot));
      expect(await snapshotFiles(throughMcp.modelRoot)).toEqual(await snapshotFiles(throughCli.modelRoot));
      expect(results[0]).toMatchObject({ feature_id: "FEAT-004", event_id: expect.stringMatching(/^EVT-/) });
      expect(results[2]).toMatchObject({ test_id: "TEST-002", from_acceptance_criterion_id: "AC-002", acceptance_criterion_id: "AC-001", event_id: expect.stringMatching(/^EVT-/) });
      expect(YAML.parse(await readFile(String(results[0].file), "utf8"))).toMatchObject({ type: "FeatureAdded", actor: { type: "agent", id: "tester" } });
    },
    SLOW,
  );

  it(
    "refuse what the matching commands refuse, with the same message, writing no event [TEST-383]",
    async () => {
      const store = await fixture();
      const mcp = await client(await serve(store));
      const before = await snapshotFiles(store.eventsRoot);
      const refusals: Array<[string, Record<string, string | string[] | boolean>]> = [
        ["create-feature", { capability: "CAP-404", name: "Orphan", description: "Has no capability." }],
        ["change-acceptance-criterion", { acceptance_criterion: "AC-005", text: "Given paper, then print." }],
        ["move-test", { test: "TEST-001", acceptance_criterion: "AC-001" }],
        ["change-test", { test: "TEST-001", exclude_platform: ["windows"], no_excluded_platforms: true }],
        ["set-feature-status", { feature: "FEAT-001", status: "finished" }],
      ];
      for (const [command, args] of refusals) {
        const message = await toolError(mcp, command.replaceAll("-", "_"), args);
        expect(message.length, command).toBeGreaterThan(0);
        const run = await runCommand(store, command, asOptions(args));
        expect(run.code, command).not.toBe(0);
        expect(run.stderr, command).toContain(message);
      }
      expect(await snapshotFiles(store.eventsRoot)).toEqual(before);
    },
    SLOW,
  );

  it("update an open review page without it reloading [TEST-384]", async () => {
    const store = await fixture();
    const server = await serve(store, { liveUpdates: true });
    const mcp = await client(server);
    const stream = await fetch(new URL("/api/projection/stream", server.url));
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    cleanups.push(() => reader.cancel());
    let received = "";
    const waitFor = async (text: string) => {
      const deadline = Date.now() + 15_000;
      while (!received.includes(text)) {
        if (Date.now() > deadline) throw new Error(`The page never received ${text}`);
        const { value, done } = await reader.read();
        if (done) throw new Error("The stream ended");
        received += value;
      }
    };
    // The page first receives the projection as it is.
    await waitFor("event: projection");
    expect(received).not.toContain("Live capability");

    await callTool(mcp, "create_capability", { name: "Live capability", description: "Added through MCP." });
    await waitFor("Live capability");
  });

  it(
    "record the actor_id given, or else the matching command's default, as an agent [TEST-385]",
    async () => {
      const store = await fixture();
      const mcp = await client(await serve(store));
      const actorOf = async (file: unknown) => YAML.parse(await readFile(String(file), "utf8")).actor;

      const named = await callTool(mcp, "create_capability", { name: "Named", description: "Made by a named agent.", actor_id: "claude-test" });
      expect(await actorOf(named.file)).toEqual({ type: "agent", id: "claude-test" });

      const unnamed = await callTool(mcp, "create_capability", { name: "Unnamed", description: "Made without an actor id." });
      const run = await runCommand(store, "create-capability", ["--name", "By the command", "--description", "Made by the command."]);
      expect(run.code, run.stderr).toBe(0);
      const commandFile = /wrote: (.+)/.exec(run.stdout)![1].trim();
      expect(await actorOf(unnamed.file)).toEqual(await actorOf(commandFile));
      expect((await actorOf(unnamed.file)).type).toBe("agent");
    },
    SLOW,
  );

  it(
    "made at the same moment are applied one at a time, each with its own id [TEST-386]",
    async () => {
      const store = await fixture();
      const server = await serve(store);
      const before = (await listFilesRecursive(store.eventsRoot)).length;
      const clients = await Promise.all(Array.from({ length: 5 }, () => client(server)));

      const results = await Promise.all(clients.map((each, index) => callTool<{ capability_id: string; event_id: string }>(each, "create_capability", { name: `Parallel ${index}`, description: "Made at the same moment." })));

      expect(new Set(results.map((result) => result.capability_id)).size).toBe(5);
      expect(new Set(results.map((result) => result.event_id)).size).toBe(5);
      expect((await listFilesRecursive(store.eventsRoot)).length).toBe(before + 5);
      expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
    },
    SLOW,
  );
});
