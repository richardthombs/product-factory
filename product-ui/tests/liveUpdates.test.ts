import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { createTest } from "../../product-tools/src/commands/createTest.js";
import { runFetchTestResults } from "../../product-tools/src/commands/fetchTestResults.js";
import { notifyEventsAppended } from "../../product-tools/src/notifications/publish.js";
import { runReporterProject, writeReporterProject } from "../../product-tools/tests/helpers/reporterProject.js";
import type { ProjectionResponse } from "../src/contract/projectionViewModel.js";
import { loadProjection, PROJECTION_API_PATH, PROJECTION_STREAM_EVENT, PROJECTION_STREAM_PATH, startReviewServer, type ReviewServer } from "../src/server/reviewServer.js";
import { createScaleRepository } from "./helpers/scaleRepository.js";
import { createFeatureWithRequirement } from "../../product-tools/tests/helpers/specify.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function seedRepository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "live-updates-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const eventsRoot = path.join(root, "product-events");
  const modelRoot = path.join(root, "product-model");
  const common = { eventsRoot, modelRoot, actorId: "test", actorType: "agent" as const };
  await createProduct({ ...common, name: "Example", description: "Example product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "Export", description: "Export documents.", occurredAt: "2026-06-01T10:00:00.000Z" });
  return { root, eventsRoot, modelRoot, common };
}

async function startServer(eventsRoot: string): Promise<ReviewServer> {
  const server = await startReviewServer({ eventsRoot, port: 0, serveUi: false });
  cleanups.push(() => server.close());
  return server;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVER_PROCESS_SCRIPT = path.join(REPO_ROOT, "product-ui", "tests", "helpers", "reviewServerProcess.ts");

/** Starts a review server in a process of its own, as a second `npm run review-ui` would run. */
async function startServerProcess(eventsRoot: string): Promise<{ url: string; role: string }> {
  const child = spawn(process.execPath, ["--import", "tsx", SERVER_PROCESS_SCRIPT, eventsRoot], { cwd: REPO_ROOT, stdio: ["pipe", "pipe", "pipe"] });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        child.once("exit", () => resolve());
        child.stdin.end();
      }),
  );
  return new Promise((resolve, reject) => {
    let output = "";
    let errors = "";
    child.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString()));
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const line = output.split("\n")[0];
      if (output.includes("\n")) {
        resolve(JSON.parse(line) as { url: string; role: string });
      }
    });
    child.once("exit", (code) => reject(new Error(`The review server process exited with code ${code} before it was ready: ${errors}`)));
  });
}

type Stream = {
  received: ProjectionResponse[];
  /** Waits for a pushed projection that satisfies the predicate, and returns it. */
  next(predicate: (response: ProjectionResponse) => boolean, timeoutMs?: number): Promise<ProjectionResponse>;
};

/** Reads the server-sent events stream the review page listens to. */
async function openStream(server: { url: string }): Promise<Stream> {
  const controller = new AbortController();
  const response = await fetch(new URL(PROJECTION_STREAM_PATH, server.url), { signal: controller.signal });
  expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/);
  const received: ProjectionResponse[] = [];
  const waiters = new Set<() => void>();
  cleanups.push(() => controller.abort());

  void (async () => {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffered = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffered += value;
        let end = buffered.indexOf("\n\n");
        while (end >= 0) {
          const block = buffered.slice(0, end);
          buffered = buffered.slice(end + 2);
          const lines = block.split("\n");
          if (lines.includes(`event: ${PROJECTION_STREAM_EVENT}`)) {
            const data = lines.filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
            received.push(JSON.parse(data) as ProjectionResponse);
            waiters.forEach((wake) => wake());
          }
          end = buffered.indexOf("\n\n");
        }
      }
    } catch {
      // Aborted when the test finishes.
    }
  })();

  return {
    received,
    next(predicate, timeoutMs = 2000) {
      return new Promise((resolve, reject) => {
        const check = () => {
          const match = received.find(predicate);
          if (match) {
            waiters.delete(check);
            clearTimeout(timer);
            resolve(match);
          }
        };
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`No matching projection within ${timeoutMs}ms; received ${received.length}`));
        }, timeoutMs);
        waiters.add(check);
        check();
      });
    },
  };
}

const capabilityNames = (response: ProjectionResponse) =>
  response.status === "ok" ? response.projection.capabilities.map((capability) => capability.name) : [];

describe("live review updates", () => {
  it("pushes a projection with the new capability within two seconds of a command appending it [TEST-210]", async () => {
    const { eventsRoot, common } = await seedRepository();
    const server = await startServer(eventsRoot);
    expect(server.notificationRole()).toBe("hub");
    const stream = await openStream(server);
    await stream.next((response) => capabilityNames(response).includes("Export"));

    const appendedAt = Date.now();
    await createCapability({ ...common, name: "Import", description: "Import documents.", occurredAt: "2026-06-01T11:00:00.000Z" });
    const pushed = await stream.next((response) => capabilityNames(response).includes("Import"));
    expect(Date.now() - appendedAt).toBeLessThan(2000);
    expect(capabilityNames(pushed)).toEqual(["Export", "Import"]);
  });

  it("lets a second review server for the same repository subscribe to the first one's hub, and both push updates [TEST-212]", async () => {
    const { eventsRoot, common } = await seedRepository();
    const first = await startServer(eventsRoot);
    // In its own process, as in real use: two servers in one process would wait for each other's work.
    const second = await startServerProcess(eventsRoot);
    expect(first.notificationRole()).toBe("hub");
    expect(second.role).toBe("subscriber");
    const firstStream = await openStream(first);
    const secondStream = await openStream(second);
    await Promise.all([firstStream.next(() => true), secondStream.next(() => true)]);

    await createCapability({ ...common, name: "Import", description: "Import documents.", occurredAt: "2026-06-01T11:00:00.000Z" });
    const hasImport = (response: ProjectionResponse) => capabilityNames(response).includes("Import");
    await Promise.all([firstStream.next(hasImport), secondStream.next(hasImport)]);
  });

  it("pushes the validation errors when appended events make the stream invalid [TEST-213]", async () => {
    const { eventsRoot } = await seedRepository();
    const server = await startServer(eventsRoot);
    const stream = await openStream(server);
    await stream.next((response) => response.status === "ok");

    const directory = path.join(eventsRoot, "2026", "06", "01");
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, "EVT-20260601-0100-feature-added.yaml"),
      YAML.stringify({
        id: "EVT-20260601-0100",
        type: "FeatureAdded",
        occurred_at: "2026-06-01T13:00:00.000Z",
        actor: { type: "human", id: "tester" },
        payload: { feature_id: "FEAT-009", capability_id: "CAP-999", name: "Orphan", description: "No such capability." },
      }),
      "utf8",
    );
    await notifyEventsAppended(eventsRoot, ["EVT-20260601-0100"]);

    const pushed = await stream.next((response) => response.status === "invalid");
    if (pushed.status !== "invalid") throw new Error("expected validation errors");
    expect(pushed.errors.some((error) => error.message.includes("CAP-999"))).toBe(true);
  });

  it("re-projects from the event files on request after they change outside the commands [TEST-216]", async () => {
    const { eventsRoot } = await seedRepository();
    const server = await startServer(eventsRoot);
    const get = async () => (await (await fetch(new URL(PROJECTION_API_PATH, server.url))).json()) as ProjectionResponse;
    expect(capabilityNames(await get())).toEqual(["Export"]);

    // As a git checkout or pull would: files change, and no command runs.
    const directory = path.join(eventsRoot, "2026", "06", "01");
    await writeFile(
      path.join(directory, "EVT-20260601-0100-capability-added.yaml"),
      YAML.stringify({
        id: "EVT-20260601-0100",
        type: "CapabilityAdded",
        occurred_at: "2026-06-01T13:00:00.000Z",
        actor: { type: "human", id: "tester" },
        payload: { capability_id: "CAP-002", name: "Checked out", description: "Arrived with a checkout." },
      }),
      "utf8",
    );

    expect(capabilityNames(await get())).toEqual(["Export", "Checked out"]);
  });

  it("pushes a projection with a test run's results within two seconds of the run finishing [TEST-217]", async () => {
    const { root, eventsRoot, modelRoot, common } = await seedRepository();
    await createFeatureWithRequirement({
      ...common,
      capabilityId: "CAP-001",
      name: "Export to Markdown",
      description: "Exports requirements as Markdown.",
      requirementDescription: "The system shall export requirements as Markdown.",
      acceptanceCriterionTexts: ["Given requirements, when exported, then Markdown is returned."],
      occurredAt: "2026-06-01T11:00:00.000Z",
    });
    await createTest({ eventsRoot, modelRoot, acceptanceCriterionId: "AC-001", description: "Export and check.", occurredAt: "2026-06-01T12:00:00.000Z" });
    const server = await startServer(eventsRoot);
    const stream = await openStream(server);
    await stream.next((response) => response.status === "ok");

    await writeReporterProject(root, 'it("exports [TEST-001]", () => { expect(1).toBe(1); });\n');
    const run = await runReporterProject(root);
    expect(run.status, run.output).toBe(0);

    const pushed = await stream.next((response) => response.status === "ok" && response.projection.testResults.runCount === 1, 2000);
    if (pushed.status !== "ok") throw new Error("expected a projection");
    const criterion = pushed.projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0];
    expect(criterion.tests[0].results[0].lastResult).toMatchObject({ status: "passed" });
  });

  it("pushes a projection with imported results within two seconds of fetch-test-results importing them [TEST-246]", async () => {
    const { root, eventsRoot, modelRoot, common } = await seedRepository();
    await createFeatureWithRequirement({
      ...common,
      capabilityId: "CAP-001",
      name: "Export to Markdown",
      description: "Exports requirements as Markdown.",
      requirementDescription: "The system shall export requirements as Markdown.",
      acceptanceCriterionTexts: ["Given requirements, when exported, then Markdown is returned."],
      occurredAt: "2026-06-01T11:00:00.000Z",
    });
    await createTest({ eventsRoot, modelRoot, acceptanceCriterionId: "AC-001", description: "Export and check.", occurredAt: "2026-06-01T12:00:00.000Z" });
    await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify({ testResults: { sources: [{ name: "shared", type: "folder", path: "downloads" }] } }), "utf8");
    await mkdir(path.join(root, "downloads"));
    const line = (sequence: number, body: Record<string, unknown>) =>
      JSON.stringify({ schema_version: 1, run_id: "run-shared", sequence, occurred_at: `2026-06-02T09:00:0${sequence}.000Z`, ...body });
    await writeFile(
      path.join(root, "downloads", "run-shared.jsonl"),
      [
        line(1, { type: "run_started", commit: null, branch: "main", dirty: false, source: "ci", platform: { os: "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } }),
        line(2, { type: "test_started", test_id: "TEST-001" }),
        line(3, { type: "test_finished", test_id: "TEST-001", status: "passed", duration_ms: 3 }),
        line(4, { type: "run_finished" }),
      ].join("\n") + "\n",
      "utf8",
    );
    const server = await startServer(eventsRoot);
    const stream = await openStream(server);
    await stream.next((response) => response.status === "ok");

    expect(await runFetchTestResults([], { cwd: root, log: () => undefined })).toBe(0);
    const importedAt = Date.now();
    const pushed = await stream.next((response) => response.status === "ok" && response.projection.testResults.runCount === 1, 2000);
    expect(Date.now() - importedAt).toBeLessThan(2000);
    if (pushed.status !== "ok") throw new Error("expected a projection");
    const test = pushed.projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0].tests[0];
    expect(test.results[0].lastResult).toMatchObject({ runId: "run-shared", importedFrom: "shared" });
  });

  describe("on a realistically sized repository", () => {
    it("pushes the updated projection within two seconds with 2,000 events and results from 25 commits [TEST-308]", async () => {
      const repository = await createScaleRepository({ events: 2000, commits: 25 });
      cleanups.push(() => rm(repository.root, { recursive: true, force: true }));
      const server = await startServer(repository.eventsRoot);
      const stream = await openStream(server);
      // The first projection reads everything; it is not what the promise is about.
      const first = await stream.next((response) => response.status === "ok", 30_000);
      if (first.status !== "ok") throw new Error("expected a projection");
      expect(first.projection.testResults.runCount).toBe(25);

      await createCapability({ eventsRoot: repository.eventsRoot, modelRoot: repository.modelRoot, name: "Added later", description: "Appended by a command.", occurredAt: "2026-06-03T09:00:00.000Z" });
      // Measured from when the command has written and announced the event.
      const announcedAt = Date.now();
      await stream.next((response) => capabilityNames(response).includes("Added later"));
      expect(Date.now() - announcedAt).toBeLessThan(2000);
    });

    it("runs the same number of Git commands whether results come from 1 commit or from 25 [TEST-309]", async () => {
      const counts: number[] = [];
      for (const commits of [1, 25]) {
        const repository = await createScaleRepository({ events: 200, commits });
        cleanups.push(() => rm(repository.root, { recursive: true, force: true }));
        let gitCommands = 0;
        const response = await loadProjection(repository.eventsRoot, repository.testEventsDir, { onGitCommand: () => (gitCommands += 1) });
        if (response.status !== "ok") throw new Error("expected a projection");
        expect(response.projection.testResults.runCount).toBe(commits);
        counts.push(gitCommands);
      }
      expect(counts[0]).toBe(counts[1]);
    });
  });
});
