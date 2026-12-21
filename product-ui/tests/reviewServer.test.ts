import { access, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { setFeatureStatus } from "../../product-tools/src/commands/setFeatureStatus.js";
import type { ProjectionResponse, ProjectionViewModel } from "../src/contract/projectionViewModel.js";
import { PROJECTION_API_PATH, startReviewServer, type ReviewServer } from "../src/server/reviewServer.js";
import { createFeatureWithRequirement } from "../../product-tools/tests/helpers/specify.js";

const tempDirs: string[] = [];
const servers: ReviewServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function seedEventStore(): Promise<{ eventsRoot: string; modelRoot: string }> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "review-server-"));
  tempDirs.push(tempRoot);
  const eventsRoot = path.join(tempRoot, "product-events");
  const modelRoot = path.join(tempRoot, "product-model");
  const common = { eventsRoot, modelRoot, actorId: "test", actorType: "agent" as const };

  await createProduct({ ...common, name: "Example", description: "Example product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "Export", description: "Export documents.", occurredAt: "2026-06-01T10:00:00.000Z" });
  await createFeatureWithRequirement({
    ...common,
    capabilityId: "CAP-001",
    name: "Export to Markdown",
    description: "Exports requirements as Markdown.",
    requirementDescription: "The system shall export requirements as Markdown.",
    acceptanceCriterionTexts: ["Given requirements, when exported, then Markdown is returned."],
    occurredAt: "2026-06-01T11:00:00.000Z",
  });
  await setFeatureStatus({ ...common, featureId: "FEAT-001", status: "in_delivery", occurredAt: "2026-06-01T12:00:00.000Z" });

  return { eventsRoot, modelRoot };
}

async function writeEvent(eventsRoot: string, fileName: string, event: Record<string, unknown>): Promise<void> {
  const directory = path.join(eventsRoot, "2026", "06", "01");
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, fileName), YAML.stringify(event), "utf8");
}

async function getProjection(server: ReviewServer): Promise<{ status: number; body: ProjectionResponse }> {
  const response = await fetch(new URL(PROJECTION_API_PATH, server.url));
  return { status: response.status, body: (await response.json()) as ProjectionResponse };
}

describe("review server", () => {
  it("serves the projection of the current event files without requiring a rebuild [TEST-041] [TEST-042]", async () => {
    const { eventsRoot, modelRoot } = await seedEventStore();

    // Remove the generated model and add an event that has never been projected.
    await rm(modelRoot, { recursive: true, force: true });
    await writeEvent(eventsRoot, "EVT-20260601-0100-capability-added.yaml", {
      id: "EVT-20260601-0100",
      type: "CapabilityAdded",
      occurred_at: "2026-06-01T13:00:00.000Z",
      actor: { type: "human", id: "tester" },
      payload: { capability_id: "CAP-002", name: "Unprojected", description: "Added without a rebuild." },
    });

    const server = await startReviewServer({ eventsRoot, port: 0, serveUi: false });
    servers.push(server);
    const { status, body } = await getProjection(server);

    expect(status).toBe(200);
    if (body.status !== "ok") {
      throw new Error(`Expected a projection, got ${JSON.stringify(body)}`);
    }

    const { projection } = body;
    expect(projection.product.name).toBe("Example");
    expect(projection.source.lastEventId).toBe("EVT-20260601-0100");
    expect(projection.capabilities.map((capability) => capability.id)).toEqual(["CAP-001", "CAP-002"]);
    expect(projection.capabilities[1].name).toBe("Unprojected");

    const feature = projection.capabilities[0].features[0];
    expect(feature).toMatchObject({ id: "FEAT-001", status: "in_delivery" });
    expect(feature.requirements[0].acceptanceCriteria[0].id).toBe("AC-001");

    await expect(access(modelRoot)).rejects.toThrow();
  });

  it("reports validation errors instead of a projection when the event stream is invalid", async () => {
    const { eventsRoot } = await seedEventStore();
    await writeEvent(eventsRoot, "EVT-20260601-0100-feature-added.yaml", {
      id: "EVT-20260601-0100",
      type: "FeatureAdded",
      occurred_at: "2026-06-01T13:00:00.000Z",
      actor: { type: "human", id: "tester" },
      payload: { feature_id: "FEAT-002", capability_id: "CAP-999", name: "Orphan", description: "No such capability." },
    });

    const server = await startReviewServer({ eventsRoot, port: 0, serveUi: false });
    servers.push(server);
    const { status, body } = await getProjection(server);

    expect(status).toBe(422);
    expect(body.status).toBe("invalid");
    if (body.status === "invalid") {
      expect(body.errors.some((error) => error.message.includes("CAP-999"))).toBe(true);
    }
  });

  it("does not serve the UI or other API paths when the UI is disabled", async () => {
    const { eventsRoot } = await seedEventStore();
    const server = await startReviewServer({ eventsRoot, port: 0, serveUi: false });
    servers.push(server);

    expect((await fetch(new URL("/api/unknown", server.url))).status).toBe(404);
    expect((await fetch(server.url)).status).toBe(404);
    expect((await fetch(new URL(PROJECTION_API_PATH, server.url), { method: "POST" })).status).toBe(405);
  });

  it("reads test results from the test-events folder on every request [TEST-108]", async () => {
    const { eventsRoot } = await seedEventStore();
    const { createTest } = await import("../../product-tools/src/commands/createTest.js");
    await createTest({ eventsRoot, modelRoot: path.join(path.dirname(eventsRoot), "product-model"), acceptanceCriterionId: "AC-001", description: "Export and check.", occurredAt: "2026-06-01T12:30:00.000Z" });
    const testEventsDir = path.join(path.dirname(eventsRoot), "test-events");

    const server = await startReviewServer({ eventsRoot, port: 0, serveUi: false });
    servers.push(server);

    // No folder yet: nothing received, and the test has never run.
    let { body } = await getProjection(server);
    if (body.status !== "ok") throw new Error("expected a projection");
    expect(body.projection.testResults).toMatchObject({ received: false, runCount: 0, folder: testEventsDir });
    const testOf = (projection: ProjectionViewModel) => projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0];
    expect(testOf(body.projection).tests[0].results[0].lastResult).toBeNull();
    expect(testOf(body.projection).testStatus).toMatchObject({ neverRun: true, platforms: [] });

    // A run arrives while the server is running; the next request includes it.
    await mkdir(testEventsDir, { recursive: true });
    const line = (sequence: number, body: Record<string, unknown>) =>
      JSON.stringify({ schema_version: 1, run_id: "run-1", sequence, occurred_at: `2026-06-02T09:00:0${sequence}.000Z`, ...body });
    await writeFile(
      path.join(testEventsDir, "run-1.jsonl"),
      [
        line(1, { type: "run_started", commit: null, branch: "main", dirty: false, source: "local" }),
        line(2, { type: "test_started", test_id: "TEST-001" }),
        line(3, { type: "test_finished", test_id: "TEST-001", status: "passed", duration_ms: 5 }),
        line(4, { type: "run_finished" }),
      ].join("\n") + "\n",
      "utf8",
    );

    ({ body } = await getProjection(server));
    if (body.status !== "ok") throw new Error("expected a projection");
    expect(body.projection.testResults).toMatchObject({ received: true, runCount: 1 });
    expect(testOf(body.projection).tests[0].results[0].lastResult).toMatchObject({ status: "passed", runId: "run-1", finishedAt: "2026-06-02T09:00:03.000Z" });
    expect(testOf(body.projection).testStatus.platforms[0]?.status).toBe("all_passed");
  });

  it("shows every test as never run after the test-events folder is deleted, and the next run recreates it [TEST-120]", async () => {
    const { eventsRoot } = await seedEventStore();
    const { createTest } = await import("../../product-tools/src/commands/createTest.js");
    const { TestRunWriter } = await import("../../product-tools/src/testResults/writer.js");
    await createTest({ eventsRoot, modelRoot: path.join(path.dirname(eventsRoot), "product-model"), acceptanceCriterionId: "AC-001", description: "Export and check.", occurredAt: "2026-06-01T12:30:00.000Z" });
    const testEventsDir = path.join(path.dirname(eventsRoot), "test-events");
    const git = { commit: null, branch: "main", dirty: false };
    const runOnce = () => {
      const writer = TestRunWriter.start({ eventsDir: testEventsDir, git, source: "local" });
      writer.testStarted("TEST-001");
      writer.testFinished({ testId: "TEST-001", status: "passed", durationMs: 1 });
      writer.finish();
    };
    const server = await startReviewServer({ eventsRoot, port: 0, serveUi: false });
    servers.push(server);
    const lastResultAndReceived = async () => {
      const { status, body } = await getProjection(server);
      if (body.status !== "ok") throw new Error(`expected a projection, got ${status}`);
      const criterion = body.projection.capabilities[0].features[0].requirements[0].acceptanceCriteria[0];
      return { received: body.projection.testResults.received, lastResult: criterion.tests[0].results[0].lastResult, verification: criterion.testStatus.neverRun ? "never_run" : criterion.testStatus.platforms[0]?.status };
    };

    runOnce();
    expect(await lastResultAndReceived()).toMatchObject({ received: true, lastResult: { status: "passed" }, verification: "all_passed" });

    await rm(testEventsDir, { recursive: true, force: true });
    expect(await lastResultAndReceived()).toEqual({ received: false, lastResult: null, verification: "never_run" });

    runOnce();
    await access(testEventsDir);
    expect(await lastResultAndReceived()).toMatchObject({ received: true, lastResult: { status: "passed" } });
  });
});

