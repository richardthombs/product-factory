import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createAcceptanceCriterion } from "../../../product-tools/src/commands/createAcceptanceCriterion.js";
import { createCapability } from "../../../product-tools/src/commands/createCapability.js";
import { createProduct } from "../../../product-tools/src/commands/createProduct.js";
import { createTest } from "../../../product-tools/src/commands/createTest.js";
import { deprecateRequirement } from "../../../product-tools/src/commands/deprecateEntity.js";
import { setFeatureStatus } from "../../../product-tools/src/commands/setFeatureStatus.js";
import { createFeatureWithRequirement, createRequirementWithCriteria } from "../../../product-tools/tests/helpers/specify.js";

const execFileAsync = promisify(execFile);

export type McpFixture = { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string; git: (...args: string[]) => Promise<string>; remove: () => Promise<void> };

/**
 * A temporary Git repository with a small product model and test results:
 *
 * PROD-001
 * ├── CAP-001
 * │   ├── FEAT-001                    REQ-001: AC-001 (TEST-001), AC-002 (TEST-002)
 * │   │                               REQ-004, deprecated: AC-005
 * │   └── FEAT-002, in_delivery       REQ-002: AC-003 (TEST-003), AC-006
 * └── CAP-002
 *     └── FEAT-003                    REQ-003: AC-004
 *
 * Results: on linux TEST-001 passed and TEST-002 failed; on windows both
 * passed. TEST-003 has never run.
 */
export async function createMcpFixture(): Promise<McpFixture> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mcp-fixture-"));
  const folders = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  const testEventsDir = path.join(root, "test-events");
  let minute = 0;
  const at = () => `2026-06-01T09:${String(minute++).padStart(2, "0")}:00.000Z`;
  await createProduct({ ...folders, name: "Product", description: "A product.", occurredAt: at() });
  await createCapability({ ...folders, name: "First capability", description: "Does the first thing.", occurredAt: at() });
  await createCapability({ ...folders, name: "Second capability", description: "Does the second thing.", occurredAt: at() });
  const feature = (capabilityId: string, name: string, criteria: string[]) =>
    createFeatureWithRequirement({ ...folders, capabilityId, name, description: `${name} feature.`, requirementDescription: `The system shall ${name.toLowerCase()}.`, acceptanceCriterionTexts: criteria, occurredAt: at() });
  await feature("CAP-001", "Export reports", ["Given a report, when exported, then a file is written.", "Given no report, when exported, then nothing is written."]);
  await feature("CAP-001", "Import reports", ["Given a file, when imported, then a report is created."]);
  await feature("CAP-002", "Archive reports", ["Given an old report, when archived, then it is hidden."]);
  await createRequirementWithCriteria({ ...folders, featureId: "FEAT-001", description: "The system shall print reports.", acceptanceCriterionTexts: ["Given a report, when printed, then paper comes out."], occurredAt: at() });
  await createAcceptanceCriterion({ ...folders, requirementId: "REQ-002", text: "Given a broken file, when imported, then an error is shown.", occurredAt: at() });
  await createTest({ ...folders, acceptanceCriterionId: "AC-001", description: "Export a report.", occurredAt: at() });
  await createTest({ ...folders, acceptanceCriterionId: "AC-002", description: "Export nothing.", occurredAt: at() });
  await createTest({ ...folders, acceptanceCriterionId: "AC-003", description: "Import a report.", occurredAt: at() });
  await setFeatureStatus({ ...folders, featureId: "FEAT-002", status: "in_delivery", reason: "Being built.", occurredAt: at() });
  await deprecateRequirement({ ...folders, requirementId: "REQ-004", reason: "Nobody prints any more.", occurredAt: at() });

  await mkdir(testEventsDir);
  await writeRun(testEventsDir, "run-linux", "linux", { "TEST-001": "passed", "TEST-002": "failed" });
  await writeRun(testEventsDir, "run-windows", "windows", { "TEST-001": "passed", "TEST-002": "passed" });

  const git = async (...args: string[]) =>
    (await execFileAsync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: root })).stdout;
  await git("init", "--quiet", "--initial-branch=main");
  await git("add", "product-events");
  await git("commit", "--quiet", "-m", "Product model");
  return { root, ...folders, testEventsDir, git, remove: () => rm(root, { recursive: true, force: true }) };
}

/** Writes a finished test run on one platform in which each listed test has the outcome given. */
export async function writeRun(testEventsDir: string, runId: string, platform: string, outcomes: Record<string, "passed" | "failed">): Promise<void> {
  let sequence = 0;
  const line = (body: Record<string, unknown>) =>
    JSON.stringify({ schema_version: 1, run_id: runId, sequence: ++sequence, occurred_at: new Date(Date.UTC(2026, 5, 2, 10, 0, sequence)).toISOString(), ...body });
  const lines = [line({ type: "run_started", commit: "a".repeat(40), branch: "main", dirty: false, source: "local", platform: { os: platform, arch: "x64", runtime: "node", runtime_version: "24.0.0" } })];
  for (const [testId, status] of Object.entries(outcomes)) {
    lines.push(line({ type: "test_started", test_id: testId }));
    lines.push(line({ type: "test_finished", test_id: testId, status, duration_ms: 5, ...(status === "failed" ? { message: `${testId} failed` } : {}) }));
  }
  lines.push(line({ type: "run_finished" }));
  await writeFile(path.join(testEventsDir, `${runId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
}

/** An MCP client connected to a URL, or to anything that answers web-standard requests. */
export async function connectClient(target: string | { url: string; fetch: (request: Request) => Promise<Response> }, mode: "legacy" | "auto" = "auto"): Promise<Client> {
  const client = new Client({ name: "product-factory-tests", version: "1.0.0" }, mode === "auto" ? { versionNegotiation: { mode: "auto" } } : {});
  const transport =
    typeof target === "string"
      ? new StreamableHTTPClientTransport(new URL(target))
      : new StreamableHTTPClientTransport(new URL(target.url), {
          // A web-standard Request keeps its host in the URL; give it the Host header a real connection would carry.
          fetch: (url, init) => {
            const request = new Request(url, init);
            const headers = new Headers(request.headers);
            headers.set("host", new URL(request.url).host);
            return target.fetch(new Request(request, { headers }));
          },
        });
  await client.connect(transport);
  return client;
}

/** Calls a tool and returns its structured result, failing if the tool reported an error. */
export async function callTool<T = Record<string, unknown>>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  }
  return result.structuredContent as T;
}

/** Calls a tool that should fail and returns its error message. */
export async function toolError(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const result = await client.callTool({ name, arguments: args });
  if (!result.isError) {
    throw new Error(`${name} succeeded, but should have failed: ${JSON.stringify(result.structuredContent)}`);
  }
  return (result.content as Array<{ type: string; text: string }>).map((block) => block.text).join("\n");
}
