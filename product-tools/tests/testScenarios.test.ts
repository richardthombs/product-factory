import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeTest } from "../src/commands/changeTest.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import { projectModel } from "../src/projection/projectModel.js";
import { listFilesRecursive } from "../src/util/fs.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string };

async function storeWithAcceptanceCriterion(prefix: string): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  const eventsRoot = path.join(root, "product-events");
  const modelRoot = path.join(root, "product-model");

  await createProduct({ name: "P", description: "Product.", occurredAt: "2026-05-31T09:00:00.000Z", eventsRoot, modelRoot });
  await createCapability({ name: "C", description: "Capability.", occurredAt: "2026-05-31T09:05:00.000Z", eventsRoot, modelRoot });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "F",
    description: "Feature.",
    requirementDescription: "R",
    acceptanceCriterionTexts: ["Given a scenario, when it runs, then it passes."],
    occurredAt: "2026-05-31T09:10:00.000Z",
    eventsRoot,
    modelRoot,
  });

  return { root, eventsRoot, modelRoot };
}

/** A TestCreated event in the shape recorded before tests had scenario descriptions. */
async function writeLegacyTestCreated(eventsRoot: string, filePath: string, testName: string): Promise<void> {
  const directory = path.join(eventsRoot, "2026", "05", "31");
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, "EVT-20260531-0099-test-created.yaml"),
    YAML.stringify({
      id: "EVT-20260531-0099",
      type: "TestCreated",
      occurred_at: "2026-05-31T09:20:00.000Z",
      actor: { type: "agent", id: "test_agent" },
      payload: { test_id: "TEST-001", acceptance_criterion_id: "AC-001", file_path: filePath, test_name: testName },
    }),
    "utf8",
  );
}

async function snapshotFiles(root: string): Promise<Map<string, string>> {
  const files = await listFilesRecursive(root);
  return new Map(await Promise.all(files.map(async (file) => [file, await readFile(file, "utf8")] as const)));
}

describe("test scenarios", () => {
  it("records a test scenario for one acceptance criterion without touching any source file [TEST-009]", async () => {
    const store = await storeWithAcceptanceCriterion("test-scenario-create-");
    const sourceRoot = path.join(store.root, "src");
    await mkdir(sourceRoot, { recursive: true });
    await writeFile(path.join(sourceRoot, "sample.test.ts"), 'it("does something", () => {});\n', "utf8");
    const sourceBefore = await snapshotFiles(sourceRoot);

    const result = await createTest({
      acceptanceCriterionId: "AC-001",
      description: "Run the scenario and observe that it passes.",
      occurredAt: "2026-05-31T09:15:00.000Z",
      eventsRoot: store.eventsRoot,
      modelRoot: store.modelRoot,
    });

    expect(result).toMatchObject({ testId: "TEST-001", acceptanceCriterionId: "AC-001", eventId: "EVT-20260531-0006" });
    const validation = await validateEvents(store.eventsRoot);
    expect(validation.errors).toEqual([]);
    expect(validation.events.at(-1)?.event).toMatchObject({
      type: "TestCreated",
      payload: { test_id: "TEST-001", acceptance_criterion_id: "AC-001", description: "Run the scenario and observe that it passes." },
    });
    expect(validation.events.at(-1)?.event.payload).not.toHaveProperty("file_path");
    expect(await snapshotFiles(sourceRoot)).toEqual(sourceBefore);
    expect(await readdir(store.root)).toEqual(expect.arrayContaining(["product-events", "product-model", "src"]));

    await expect(
      createTest({ acceptanceCriterionId: "AC-001", description: "Run the scenario and observe that it passes.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot }),
    ).rejects.toThrow(/already describes this scenario/);
    await expect(
      createTest({ acceptanceCriterionId: "AC-999", description: "Anything", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot }),
    ).rejects.toThrow(/does not exist/);
  });

  it("projects each test with its scenario description, or with the file path and test name of a legacy test [TEST-071]", async () => {
    const store = await storeWithAcceptanceCriterion("test-scenario-project-");
    await writeLegacyTestCreated(store.eventsRoot, "src/legacy.test.ts", "legacy behaviour");
    await createTest({ acceptanceCriterionId: "AC-001", description: "A described scenario.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

    const legacy = YAML.parse(await readFile(path.join(store.modelRoot, "tests", "TEST-001.yaml"), "utf8"));
    const described = YAML.parse(await readFile(path.join(store.modelRoot, "tests", "TEST-002.yaml"), "utf8"));
    expect(legacy).toMatchObject({ acceptance_criterion_id: "AC-001", file_path: "src/legacy.test.ts", test_name: "legacy behaviour" });
    expect(legacy).not.toHaveProperty("description");
    expect(described).toMatchObject({ acceptance_criterion_id: "AC-001", description: "A described scenario." });
    expect(described).not.toHaveProperty("file_path");

    const acceptanceCriterion = YAML.parse(await readFile(path.join(store.modelRoot, "acceptance-criteria", "AC-001.yaml"), "utf8"));
    expect(acceptanceCriterion.tests).toEqual(["TEST-001", "TEST-002"]);
  });

  it("changes a test scenario description and keeps its TEST id [TEST-072]", async () => {
    const store = await storeWithAcceptanceCriterion("test-scenario-change-");
    await createTest({ acceptanceCriterionId: "AC-001", description: "First wording.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

    const result = await changeTest({ testId: "TEST-001", description: "Second wording.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot });

    const validation = await validateEvents(store.eventsRoot);
    expect(validation.errors).toEqual([]);
    expect(validation.events.at(-1)?.event).toMatchObject({ id: result.eventId, type: "TestChanged", payload: { test_id: "TEST-001", description: "Second wording." } });
    const projected = YAML.parse(await readFile(path.join(store.modelRoot, "tests", "TEST-001.yaml"), "utf8"));
    expect(projected).toMatchObject({ id: "TEST-001", description: "Second wording.", revision: 2, last_event_id: result.eventId });
  });

  it("fails to change a test that does not exist without writing an event [TEST-073]", async () => {
    const store = await storeWithAcceptanceCriterion("test-scenario-change-missing-");
    const before = (await listFilesRecursive(store.eventsRoot)).length;

    await expect(
      changeTest({ testId: "TEST-404", description: "Anything.", eventsRoot: store.eventsRoot, modelRoot: store.modelRoot }),
    ).rejects.toThrow(/Test 'TEST-404' does not exist/);
    expect((await listFilesRecursive(store.eventsRoot)).length).toBe(before);
  });

  it("does not check test source code when validating legacy test events [TEST-074]", async () => {
    const store = await storeWithAcceptanceCriterion("test-scenario-legacy-source-");
    // The recorded file does not exist at all, and nothing annotates the test.
    await writeLegacyTestCreated(store.eventsRoot, "src/renamed-or-removed.test.ts", "a test that was renamed");

    const validation = await validateEvents(store.eventsRoot);
    expect(validation.errors).toEqual([]);
    await expect(projectModel(store.eventsRoot, store.modelRoot)).resolves.toMatchObject({ testCount: 1 });
  });

  it("accepts legacy TestCreated events that have a file path and test name but no description [TEST-075]", async () => {
    const store = await storeWithAcceptanceCriterion("test-scenario-legacy-shape-");
    await writeLegacyTestCreated(store.eventsRoot, "src/legacy.test.ts", "legacy behaviour");

    const validation = await validateEvents(store.eventsRoot);
    expect(validation.errors).toEqual([]);
    expect(validation.events.at(-1)?.event).toMatchObject({ type: "TestCreated", payload: { test_id: "TEST-001" } });

    // Half a locator, or no description and no locator, is still rejected.
    const directory = path.join(store.eventsRoot, "2026", "05", "31");
    await writeFile(
      path.join(directory, "EVT-20260531-0100-test-created.yaml"),
      YAML.stringify({
        id: "EVT-20260531-0100",
        type: "TestCreated",
        occurred_at: "2026-05-31T09:21:00.000Z",
        actor: { type: "agent", id: "test_agent" },
        payload: { test_id: "TEST-002", acceptance_criterion_id: "AC-001", file_path: "src/only-a-path.test.ts" },
      }),
      "utf8",
    );
    const invalid = await validateEvents(store.eventsRoot);
    expect(invalid.errors.map((error) => error.message)).toEqual(["payload: file_path and test_name must be given together"]);
  });

  describe("platforms a scenario does not apply to", () => {
    async function eventFiles(store: Store): Promise<string[]> {
      return (await listFilesRecursive(store.eventsRoot)).sort();
    }

    it("records the platforms a new scenario is excluded from [TEST-248]", async () => {
      const store = await storeWithAcceptanceCriterion("exclude-create-");
      const result = await createTest({
        acceptanceCriterionId: "AC-001",
        description: "Clean up a socket file left by a crashed hub.",
        excludedPlatforms: ["windows"],
        occurredAt: "2026-05-31T09:15:00.000Z",
        eventsRoot: store.eventsRoot,
        modelRoot: store.modelRoot,
      });

      const event = YAML.parse(await readFile(result.file, "utf8"));
      expect(event.payload).toMatchObject({ test_id: result.testId, excluded_platforms: ["windows"] });
      const projected = YAML.parse(await readFile(path.join(store.modelRoot, "tests", `${result.testId}.yaml`), "utf8"));
      expect(projected.excluded_platforms).toEqual(["windows"]);
      expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
    });

    it("replaces a scenario's excluded platforms, or clears them, keeping its description [TEST-249]", async () => {
      const store = await storeWithAcceptanceCriterion("exclude-change-");
      const common = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
      const created = await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "Runs everywhere but Windows.", excludedPlatforms: ["windows"], occurredAt: "2026-05-31T09:15:00.000Z" });
      const projected = async () => YAML.parse(await readFile(path.join(store.modelRoot, "tests", `${created.testId}.yaml`), "utf8"));

      const changed = await changeTest({ ...common, testId: created.testId, excludedPlatforms: ["macos"], occurredAt: "2026-05-31T09:16:00.000Z" });
      expect(YAML.parse(await readFile(changed.file, "utf8")).payload).toEqual({ test_id: created.testId, excluded_platforms: ["macos"] });
      expect(await projected()).toMatchObject({ description: "Runs everywhere but Windows.", excluded_platforms: ["macos"] });

      await changeTest({ ...common, testId: created.testId, excludedPlatforms: [], occurredAt: "2026-05-31T09:17:00.000Z" });
      const cleared = await projected();
      expect(cleared.description).toBe("Runs everywhere but Windows.");
      expect(cleared.excluded_platforms).toBeUndefined();
    });

    it("rejects a platform name that is not valid, writing nothing [TEST-250]", async () => {
      const store = await storeWithAcceptanceCriterion("exclude-invalid-");
      const common = { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
      const before = await eventFiles(store);
      await expect(createTest({ ...common, acceptanceCriterionId: "AC-001", description: "S", excludedPlatforms: ["Windows XP"] })).rejects.toThrow("Not a platform name: 'Windows XP'");
      expect(await eventFiles(store)).toEqual(before);

      const created = await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "S", occurredAt: "2026-05-31T09:15:00.000Z" });
      const afterCreate = await eventFiles(store);
      await expect(changeTest({ ...common, testId: created.testId, excludedPlatforms: ["Windows XP"] })).rejects.toThrow("Not a platform name: 'Windows XP'");
      expect(await eventFiles(store)).toEqual(afterCreate);
    });
  });
});
