import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeRequirement } from "../src/commands/changeRequirement.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import { moveRequirement } from "../src/commands/moveRequirement.js";
import { replayEvents } from "../src/projection/replay.js";
import { reconcileEvents } from "../src/reconciliation/reconcileEvents.js";
import { projectTestResults } from "../src/testResults/projectResults.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { listFilesRecursive } from "../src/util/fs.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

/**
 * A temporary store with two features:
 * FEAT-001 has REQ-001 (AC-001 with TEST-001, and AC-002); FEAT-002 has REQ-002 (AC-003).
 */
async function twoFeatureStore(prefix: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  const common = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  await createProduct({ ...common, name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "C", description: "Capability.", occurredAt: "2026-06-01T09:01:00.000Z" });
  await createFeatureWithRequirement({
    ...common,
    capabilityId: "CAP-001",
    name: "First",
    description: "First feature.",
    requirementDescription: "The system shall do the first thing.",
    acceptanceCriterionTexts: ["Given one, when it runs, then it works.", "Given two, when it runs, then it works."],
    occurredAt: "2026-06-01T09:02:00.000Z",
  });
  await createFeatureWithRequirement({
    ...common,
    capabilityId: "CAP-001",
    name: "Second",
    description: "Second feature.",
    requirementDescription: "The system shall do the second thing.",
    acceptanceCriterionTexts: ["Given three, when it runs, then it works."],
    occurredAt: "2026-06-01T09:03:00.000Z",
  });
  await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "Run the first thing.", occurredAt: "2026-06-01T09:04:00.000Z" });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return { root, ...common, git };
}

const readModel = async (modelRoot: string, folder: string, prefix: string) => {
  const files = await listFilesRecursive(path.join(modelRoot, folder));
  const file = files.find((candidate) => path.basename(candidate).startsWith(prefix));
  return YAML.parse(await readFile(file!, "utf8"));
};

describe("move-requirement", () => {
  it("moves a requirement with its acceptance criteria and test scenario to another feature, keeping their ids [TEST-259]", async () => {
    const store = await twoFeatureStore("move-requirement-");
    const before = (await listFilesRecursive(store.eventsRoot)).length;

    const result = await moveRequirement({ ...store, requirementId: "REQ-001", featureId: "FEAT-002", occurredAt: "2026-06-01T09:05:00.000Z" });

    expect(result).toMatchObject({ requirementId: "REQ-001", fromFeatureId: "FEAT-001", featureId: "FEAT-002" });
    expect((await listFilesRecursive(store.eventsRoot)).length).toBe(before + 1);
    expect(YAML.parse(await readFile(result.file, "utf8"))).toMatchObject({
      type: "RequirementMovedToFeature",
      payload: { requirement_id: "REQ-001", feature_id: "FEAT-002" },
    });

    const requirement = await readModel(store.modelRoot, "requirements", "REQ-001");
    expect(requirement).toMatchObject({ feature_id: "FEAT-002", acceptance_criterion_ids: ["AC-001", "AC-002"] });
    const criterion = await readModel(store.modelRoot, "acceptance-criteria", "AC-001");
    expect(criterion).toMatchObject({ requirement_id: "REQ-001", tests: ["TEST-001"] });
    expect((await readModel(store.modelRoot, "features", "FEAT-002")).requirement_ids).toEqual(["REQ-001", "REQ-002"]);
    expect((await readModel(store.modelRoot, "features", "FEAT-001")).requirement_ids).toEqual([]);
  });

  it("refuses a missing requirement, a missing feature or the feature it is already in, writing nothing [TEST-260]", async () => {
    const store = await twoFeatureStore("move-requirement-invalid-");
    const before = await listFilesRecursive(store.eventsRoot);

    await expect(moveRequirement({ ...store, requirementId: "REQ-099", featureId: "FEAT-002" })).rejects.toThrow("Requirement 'REQ-099' does not exist");
    await expect(moveRequirement({ ...store, requirementId: "REQ-001", featureId: "FEAT-099" })).rejects.toThrow("Feature 'FEAT-099' does not exist");
    await expect(moveRequirement({ ...store, requirementId: "REQ-001", featureId: "FEAT-001" })).rejects.toThrow(
      "Requirement 'REQ-001' is already in feature 'FEAT-001'",
    );
    expect(await listFilesRecursive(store.eventsRoot)).toEqual(before);
  });

  it("rejects RequirementMovedToFeature events for a missing requirement or feature, or that would not move it [TEST-261]", async () => {
    const cases: Array<[string, { requirement_id: string; feature_id: string }, string]> = [
      ["missing-requirement", { requirement_id: "REQ-099", feature_id: "FEAT-002" }, "references missing requirement 'REQ-099'"],
      ["missing-feature", { requirement_id: "REQ-001", feature_id: "FEAT-099" }, "references missing feature 'FEAT-099'"],
      ["same-feature", { requirement_id: "REQ-001", feature_id: "FEAT-001" }, "would not change the feature for requirement 'REQ-001'"],
    ];
    for (const [name, payload, message] of cases) {
      const store = await twoFeatureStore(`move-requirement-validate-${name}-`);
      const file = path.join(store.eventsRoot, "2026", "06", "02", "EVT-20260602-0001-requirement-moved-to-feature.yaml");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, YAML.stringify({
        id: "EVT-20260602-0001",
        type: "RequirementMovedToFeature",
        occurred_at: "2026-06-02T09:00:00Z",
        actor: { type: "agent", id: "test" },
        payload,
      }));

      const { errors } = await validateEvents(store.eventsRoot);
      expect(errors, name).toEqual([expect.objectContaining({ path: file, message: expect.stringContaining(message) })]);
    }
  });

  it("reports a conflict when the base branch changed the requirement after the branch moved it [TEST-263]", async () => {
    const store = await twoFeatureStore("move-requirement-reconcile-");
    store.git("init", "--quiet", "--initial-branch=main");
    store.git("add", "-A");
    store.git("commit", "--quiet", "-m", "base");
    store.git("checkout", "--quiet", "-b", "feature");
    const move = await moveRequirement({ ...store, requirementId: "REQ-001", featureId: "FEAT-002", occurredAt: "2026-06-03T09:00:00.000Z" });
    store.git("add", "-A");
    store.git("commit", "--quiet", "-m", "move");
    store.git("checkout", "--quiet", "main");
    await changeRequirement({ ...store, requirementId: "REQ-001", description: "The system shall do the first thing well.", occurredAt: "2026-06-02T09:00:00.000Z" });
    store.git("add", "-A");
    store.git("commit", "--quiet", "-m", "change on main");
    store.git("checkout", "--quiet", "feature");

    const report = await reconcileEvents({ baseBranch: "main", eventsRoot: store.eventsRoot, cwd: store.root });
    expect(report.status).toBe("conflicts");
    expect(report.conflicts.map((conflict) => conflict.event_id)).toEqual([move.eventId]);
    expect(report.conflicts[0]).toMatchObject({ entity_type: "requirement", entity_id: "REQ-001" });
  });

  it("counts a moved requirement's test results towards its new feature, not its old one [TEST-264]", async () => {
    const store = await twoFeatureStore("move-requirement-results-");
    const testEventsDir = path.join(store.root, "test-events");
    await mkdir(testEventsDir);
    let sequence = 0;
    const line = (body: object) => JSON.stringify({ schema_version: 1, run_id: "run-1", sequence: ++sequence, occurred_at: `2026-06-02T09:00:0${sequence}.000Z`, ...body });
    await writeFile(path.join(testEventsDir, "run-1.jsonl"), [
      line({ type: "run_started", commit: "a".repeat(40), branch: "main", dirty: false, source: "local", platform: { os: "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } }),
      line({ type: "test_started", test_id: "TEST-001" }),
      line({ type: "test_finished", test_id: "TEST-001", status: "passed", duration_ms: 5 }),
      line({ type: "run_finished" }),
    ].join("\n") + "\n");

    await moveRequirement({ ...store, requirementId: "REQ-001", featureId: "FEAT-002", occurredAt: "2026-06-01T09:05:00.000Z" });
    const validation = await validateEvents(store.eventsRoot);
    expect(validation.errors).toEqual([]);
    const results = projectTestResults({
      read: await readTestEvents(testEventsDir),
      state: replayEvents(validation.events),
      productEvents: validation.events,
      repoRoot: store.root,
      platforms: ["linux"],
    });

    const onLinux = (id: string) => results.testStatuses.get(id)?.platforms.find((entry) => entry.platform === "linux");
    expect(onLinux("FEAT-002")).toMatchObject({ total: 1, passed: 1 });
    expect(onLinux("FEAT-001")?.passed ?? 0).toBe(0);
    expect(onLinux("FEAT-001")?.total ?? 0).toBe(0);
  });
});
