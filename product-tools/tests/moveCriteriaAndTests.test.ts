import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { changeTest } from "../src/commands/changeTest.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import { moveAcceptanceCriterion } from "../src/commands/moveAcceptanceCriterion.js";
import { moveTest } from "../src/commands/moveTest.js";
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
 * A temporary store with three features, each with one requirement:
 * FEAT-001 has REQ-001 (AC-001 with TEST-001 and TEST-002, and AC-002);
 * FEAT-002 has REQ-002 (AC-003); FEAT-003 has REQ-003 (AC-004).
 */
async function threeFeatureStore(prefix: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  const common = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  await createProduct({ ...common, name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "C", description: "Capability.", occurredAt: "2026-06-01T09:01:00.000Z" });
  const feature = (name: string, criteria: string[], minute: number) =>
    createFeatureWithRequirement({
      ...common,
      capabilityId: "CAP-001",
      name,
      description: `${name} feature.`,
      requirementDescription: `The system shall do the ${name.toLowerCase()} thing.`,
      acceptanceCriterionTexts: criteria,
      occurredAt: `2026-06-01T09:0${minute}:00.000Z`,
    });
  await feature("First", ["Given one, when it runs, then it works.", "Given two, when it runs, then it works."], 2);
  await feature("Second", ["Given three, when it runs, then it works."], 3);
  await feature("Third", ["Given four, when it runs, then it works."], 4);
  await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "Run the first thing.", occurredAt: "2026-06-01T09:05:00.000Z" });
  await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "Run the first thing again.", occurredAt: "2026-06-01T09:06:00.000Z" });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return { root, ...common, git };
}

const readModel = async (modelRoot: string, folder: string, prefix: string) => {
  const files = await listFilesRecursive(path.join(modelRoot, folder));
  const file = files.find((candidate) => path.basename(candidate).startsWith(prefix));
  return YAML.parse(await readFile(file!, "utf8"));
};

describe("move-acceptance-criterion and move-test", () => {
  it("move an acceptance criterion with its tests to another requirement, and a test to another acceptance criterion, keeping their ids [TEST-352]", async () => {
    const store = await threeFeatureStore("move-criterion-");
    const before = (await listFilesRecursive(store.eventsRoot)).length;

    const criterionMove = await moveAcceptanceCriterion({ ...store, acceptanceCriterionId: "AC-001", requirementId: "REQ-002", occurredAt: "2026-06-01T09:07:00.000Z" });
    expect(criterionMove).toMatchObject({ acceptanceCriterionId: "AC-001", fromRequirementId: "REQ-001", requirementId: "REQ-002" });
    expect((await listFilesRecursive(store.eventsRoot)).length).toBe(before + 1);
    expect(YAML.parse(await readFile(criterionMove.file, "utf8"))).toMatchObject({
      type: "AcceptanceCriterionMovedToRequirement",
      payload: { acceptance_criterion_id: "AC-001", requirement_id: "REQ-002" },
    });
    expect(await readModel(store.modelRoot, "acceptance-criteria", "AC-001")).toMatchObject({ requirement_id: "REQ-002", tests: ["TEST-001", "TEST-002"] });
    expect((await readModel(store.modelRoot, "requirements", "REQ-002")).acceptance_criterion_ids).toEqual(["AC-001", "AC-003"]);
    expect((await readModel(store.modelRoot, "requirements", "REQ-001")).acceptance_criterion_ids).toEqual(["AC-002"]);

    const testMove = await moveTest({ ...store, testId: "TEST-002", acceptanceCriterionId: "AC-002", occurredAt: "2026-06-01T09:08:00.000Z" });
    expect(testMove).toMatchObject({ testId: "TEST-002", fromAcceptanceCriterionId: "AC-001", acceptanceCriterionId: "AC-002" });
    expect((await listFilesRecursive(store.eventsRoot)).length).toBe(before + 2);
    expect(YAML.parse(await readFile(testMove.file, "utf8"))).toMatchObject({
      type: "TestMovedToAcceptanceCriterion",
      payload: { test_id: "TEST-002", acceptance_criterion_id: "AC-002" },
    });
    expect(await readModel(store.modelRoot, "tests", "TEST-002")).toMatchObject({ acceptance_criterion_id: "AC-002", description: "Run the first thing again." });
    expect((await readModel(store.modelRoot, "acceptance-criteria", "AC-001")).tests).toEqual(["TEST-001"]);
    expect((await readModel(store.modelRoot, "acceptance-criteria", "AC-002")).tests).toEqual(["TEST-002"]);
    expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
  });

  it("refuse a missing entity, a missing target or the parent the entity is already in, writing nothing [TEST-353]", async () => {
    const store = await threeFeatureStore("move-criterion-invalid-");
    const before = await listFilesRecursive(store.eventsRoot);

    await expect(moveAcceptanceCriterion({ ...store, acceptanceCriterionId: "AC-099", requirementId: "REQ-002" })).rejects.toThrow("Acceptance criterion 'AC-099' does not exist");
    await expect(moveAcceptanceCriterion({ ...store, acceptanceCriterionId: "AC-001", requirementId: "REQ-099" })).rejects.toThrow("Requirement 'REQ-099' does not exist");
    await expect(moveAcceptanceCriterion({ ...store, acceptanceCriterionId: "AC-001", requirementId: "REQ-001" })).rejects.toThrow(
      "Acceptance criterion 'AC-001' is already in requirement 'REQ-001'",
    );
    await expect(moveTest({ ...store, testId: "TEST-099", acceptanceCriterionId: "AC-002" })).rejects.toThrow("Test 'TEST-099' does not exist");
    await expect(moveTest({ ...store, testId: "TEST-001", acceptanceCriterionId: "AC-099" })).rejects.toThrow("Acceptance criterion 'AC-099' does not exist");
    await expect(moveTest({ ...store, testId: "TEST-001", acceptanceCriterionId: "AC-001" })).rejects.toThrow("Test 'TEST-001' is already in acceptance criterion 'AC-001'");
    expect(await listFilesRecursive(store.eventsRoot)).toEqual(before);
  });

  it("are rejected by validation for a missing entity, a missing target or the parent the entity is already in [TEST-354]", async () => {
    const cases: Array<[string, string, Record<string, string>, string]> = [
      ["criterion-missing", "AcceptanceCriterionMovedToRequirement", { acceptance_criterion_id: "AC-099", requirement_id: "REQ-002" }, "references missing acceptance criterion 'AC-099'"],
      ["criterion-target-missing", "AcceptanceCriterionMovedToRequirement", { acceptance_criterion_id: "AC-001", requirement_id: "REQ-099" }, "references missing requirement 'REQ-099'"],
      ["criterion-same", "AcceptanceCriterionMovedToRequirement", { acceptance_criterion_id: "AC-001", requirement_id: "REQ-001" }, "would not change the requirement for acceptance criterion 'AC-001'"],
      ["test-missing", "TestMovedToAcceptanceCriterion", { test_id: "TEST-099", acceptance_criterion_id: "AC-002" }, "references missing test 'TEST-099'"],
      ["test-target-missing", "TestMovedToAcceptanceCriterion", { test_id: "TEST-001", acceptance_criterion_id: "AC-099" }, "references missing acceptance criterion 'AC-099'"],
      ["test-same", "TestMovedToAcceptanceCriterion", { test_id: "TEST-001", acceptance_criterion_id: "AC-001" }, "would not change the acceptance criterion for test 'TEST-001'"],
    ];
    for (const [name, type, payload, message] of cases) {
      const store = await threeFeatureStore(`move-validate-${name}-`);
      const slug = type.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
      const file = path.join(store.eventsRoot, "2026", "06", "02", `EVT-20260602-0001-${slug}.yaml`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, YAML.stringify({ id: "EVT-20260602-0001", type, occurred_at: "2026-06-02T09:00:00Z", actor: { type: "agent", id: "test" }, payload }));

      const { errors } = await validateEvents(store.eventsRoot);
      expect(errors, name).toEqual([expect.objectContaining({ path: file, message: expect.stringContaining(message) })]);
    }
  });

  it("report a conflict when the base branch changed the moved entity after the branch moved it [TEST-356]", async () => {
    const scenarios = [
      {
        name: "criterion",
        move: (store: Awaited<ReturnType<typeof threeFeatureStore>>) =>
          moveAcceptanceCriterion({ ...store, acceptanceCriterionId: "AC-001", requirementId: "REQ-002", occurredAt: "2026-06-03T09:00:00.000Z" }),
        change: (store: Awaited<ReturnType<typeof threeFeatureStore>>) =>
          changeAcceptanceCriterion({ ...store, acceptanceCriterionId: "AC-001", text: "Given one, when it runs, then it works well.", occurredAt: "2026-06-02T09:00:00.000Z" }),
        entity: { entity_type: "acceptance_criterion", entity_id: "AC-001" },
      },
      {
        name: "test",
        move: (store: Awaited<ReturnType<typeof threeFeatureStore>>) =>
          moveTest({ ...store, testId: "TEST-001", acceptanceCriterionId: "AC-002", occurredAt: "2026-06-03T09:00:00.000Z" }),
        change: (store: Awaited<ReturnType<typeof threeFeatureStore>>) =>
          changeTest({ ...store, testId: "TEST-001", description: "Run the first thing carefully.", occurredAt: "2026-06-02T09:00:00.000Z" }),
        entity: { entity_type: "test", entity_id: "TEST-001" },
      },
    ];
    for (const scenario of scenarios) {
      const store = await threeFeatureStore(`move-reconcile-${scenario.name}-`);
      store.git("init", "--quiet", "--initial-branch=main");
      store.git("add", "-A");
      store.git("commit", "--quiet", "-m", "base");
      store.git("checkout", "--quiet", "-b", "feature");
      const move = await scenario.move(store);
      store.git("add", "-A");
      store.git("commit", "--quiet", "-m", "move");
      store.git("checkout", "--quiet", "main");
      await scenario.change(store);
      store.git("add", "-A");
      store.git("commit", "--quiet", "-m", "change on main");
      store.git("checkout", "--quiet", "feature");

      const report = await reconcileEvents({ baseBranch: "main", eventsRoot: store.eventsRoot, cwd: store.root });
      expect(report.status, scenario.name).toBe("conflicts");
      expect(report.conflicts.map((conflict) => conflict.event_id), scenario.name).toEqual([move.eventId]);
      expect(report.conflicts[0], scenario.name).toMatchObject(scenario.entity);
    }
  });

  it("count moved tests' results towards their new parents' features, not their old one [TEST-357]", async () => {
    const store = await threeFeatureStore("move-results-");
    const testEventsDir = path.join(store.root, "test-events");
    await mkdir(testEventsDir);
    let sequence = 0;
    const line = (body: object) => JSON.stringify({ schema_version: 1, run_id: "run-1", sequence: ++sequence, occurred_at: new Date(Date.UTC(2026, 5, 2, 9, 0, sequence)).toISOString(), ...body });
    await writeFile(path.join(testEventsDir, "run-1.jsonl"), [
      line({ type: "run_started", commit: "a".repeat(40), branch: "main", dirty: false, source: "local", platform: { os: "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } }),
      ...["TEST-001", "TEST-002"].flatMap((testId) => [
        line({ type: "test_started", test_id: testId }),
        line({ type: "test_finished", test_id: testId, status: "passed", duration_ms: 5 }),
      ]),
      line({ type: "run_finished" }),
    ].join("\n") + "\n");

    // AC-001 moves, with both its tests, to REQ-002 in FEAT-002; then TEST-002 moves on to AC-004 in FEAT-003.
    await moveAcceptanceCriterion({ ...store, acceptanceCriterionId: "AC-001", requirementId: "REQ-002", occurredAt: "2026-06-01T09:07:00.000Z" });
    await moveTest({ ...store, testId: "TEST-002", acceptanceCriterionId: "AC-004", occurredAt: "2026-06-01T09:08:00.000Z" });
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
    expect(onLinux("REQ-002")).toMatchObject({ total: 1, passed: 1 });
    expect(onLinux("FEAT-003")).toMatchObject({ total: 1, passed: 1 });
    expect(onLinux("AC-004")).toMatchObject({ total: 1, passed: 1 });
    expect(onLinux("FEAT-001")?.total ?? 0).toBe(0);
    expect(onLinux("AC-001")).toMatchObject({ total: 1, passed: 1 });
  });
});
