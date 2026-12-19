import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { changeRequirement } from "../src/commands/changeRequirement.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createRequirement } from "../src/commands/createRequirement.js";
import { createTest } from "../src/commands/createTest.js";
import { setCapabilityStatus } from "../src/commands/setCapabilityStatus.js";
import { setFeatureStatus } from "../src/commands/setFeatureStatus.js";
import { projectModel } from "../src/projection/projectModel.js";
import type { ProductEvent } from "../src/schemas/events.js";
import { listFilesRecursive } from "../src/util/fs.js";
import type { LoadedEvent } from "../src/validation/types.js";
import { compareLoadedEvents, validateEvents } from "../src/validation/validateEvents.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string };

async function newStore(prefix: string): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  return { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
}

/** A product and capability dated in the past, ready for commands that use the current time. */
async function seedCapability(store: Store, capabilityOccurredAt = "2026-06-01T09:01:00.000Z"): Promise<void> {
  const { eventsRoot, modelRoot } = store;
  await createProduct({ name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z", eventsRoot, modelRoot });
  await createCapability({ name: "C", description: "Capability.", occurredAt: capabilityOccurredAt, eventsRoot, modelRoot });
}

async function writeSampleTestFile(store: Store): Promise<string> {
  const testFile = path.join(store.root, "tests", "sample.test.ts");
  await mkdir(path.dirname(testFile), { recursive: true });
  await writeFile(
    testFile,
    ['import { it } from "vitest";', "", 'it("covers both criteria", () => {});', ""].join("\n"),
    "utf8",
  );
  return testFile;
}

async function eventsById(eventsRoot: string): Promise<Map<string, ProductEvent>> {
  const validation = await validateEvents(eventsRoot);
  expect(validation.errors).toEqual([]);
  return new Map(validation.events.map(({ event }) => [event.id, event]));
}

async function replayOrder(eventsRoot: string): Promise<string[]> {
  const validation = await validateEvents(eventsRoot);
  expect(validation.errors).toEqual([]);
  return validation.events.map(({ event }) => event.id);
}

async function eventFileCount(eventsRoot: string): Promise<number> {
  return (await listFilesRecursive(eventsRoot)).filter((file) => file.endsWith(".yaml")).length;
}

async function writeEventFile(eventsRoot: string, event: Record<string, unknown>): Promise<void> {
  const directory = path.join(eventsRoot, "2026", "06", "01");
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `${String(event.id)}.yaml`), YAML.stringify(event), "utf8");
}

function loaded(id: string, occurredAt: string): LoadedEvent {
  return {
    path: `${id}.yaml`,
    event: {
      id,
      type: "CapabilityAdded",
      occurred_at: occurredAt,
      actor: { type: "agent", id: "test" },
      payload: { capability_id: "CAP-001", name: "C", description: "C" },
    } as ProductEvent,
  };
}

describe("event ordering", () => {
// AC: AC-060
  it("gives every event from one command a single timestamp and replays them in sequence order", async () => {
    const store = await newStore("ordering-single-timestamp-");
    const { eventsRoot, modelRoot } = store;
    await seedCapability(store);

    const feature = await createFeature({
      capabilityId: "CAP-001",
      name: "F",
      description: "Feature.",
      requirementDescription: "R1",
      acceptanceCriterionTexts: ["A1", "A2", "A3"],
      eventsRoot,
      modelRoot,
    });
    const requirement = await createRequirement({
      featureId: feature.featureId,
      description: "R2",
      acceptanceCriterionTexts: ["A4", "A5"],
      eventsRoot,
      modelRoot,
    });
    const testFile = await writeSampleTestFile(store);
    const tests = await createTest({
      acceptanceCriterionIds: ["AC-001", "AC-002"],
      filePath: testFile,
      testName: "covers both criteria",
      eventsRoot,
      modelRoot,
    });

    const events = await eventsById(eventsRoot);
    const order = await replayOrder(eventsRoot);
    for (const eventIds of [feature.eventIds, requirement.eventIds, tests.eventIds]) {
      expect(eventIds.length).toBeGreaterThan(1);
      const timestamps = new Set(eventIds.map((id) => events.get(id)!.occurred_at));
      expect(timestamps.size, eventIds.join(", ")).toBe(1);
      expect([...timestamps][0]).toMatch(/Z$/);
      // Replayed in the order the command wrote them.
      expect(order.filter((id) => eventIds.includes(id))).toEqual(eventIds);
    }
  });

// AC: AC-061
  it("never dates a new event before the latest event in the store", async () => {
    const store = await newStore("ordering-future-latest-");
    const { eventsRoot, modelRoot } = store;
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await seedCapability(store, future);

    const status = await setCapabilityStatus({ capabilityId: "CAP-001", status: "shaping", eventsRoot, modelRoot });
    const feature = await createFeature({
      capabilityId: "CAP-001",
      name: "F",
      description: "Feature.",
      requirementDescription: "R1",
      acceptanceCriterionTexts: ["A1"],
      eventsRoot,
      modelRoot,
    });

    const events = await eventsById(eventsRoot);
    for (const id of [status.eventId, ...feature.eventIds]) {
      expect(Date.parse(events.get(id)!.occurred_at), id).toBeGreaterThanOrEqual(Date.parse(future));
    }
    const order = await replayOrder(eventsRoot);
    expect(order.slice(-4)).toEqual([status.eventId, ...feature.eventIds]);
  });

// AC: AC-062
  it("allows an immediate change to entities that a command has just created or linked", async () => {
    const store = await newStore("ordering-immediate-change-");
    const { eventsRoot, modelRoot } = store;
    await seedCapability(store);

    // Previously the follow-up change was dated before the events it depended on and failed validation.
    await createFeature({
      capabilityId: "CAP-001",
      name: "F",
      description: "Feature.",
      requirementDescription: "R1",
      acceptanceCriterionTexts: ["A1", "A2", "A3"],
      eventsRoot,
      modelRoot,
    });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-003", text: "A3 refined", eventsRoot, modelRoot });

    const requirement = await createRequirement({
      featureId: "FEAT-001",
      description: "R2",
      acceptanceCriterionTexts: ["A4", "A5"],
      eventsRoot,
      modelRoot,
    });
    await changeRequirement({ requirementId: requirement.requirementId, description: "R2 refined", eventsRoot, modelRoot });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-005", text: "A5 refined", eventsRoot, modelRoot });

    const testFile = await writeSampleTestFile(store);
    await createTest({ acceptanceCriterionIds: ["AC-001", "AC-002"], filePath: testFile, testName: "covers both criteria", eventsRoot, modelRoot });
    await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-002", text: "A2 refined", eventsRoot, modelRoot });
    await setFeatureStatus({ featureId: "FEAT-001", status: "implemented", eventsRoot, modelRoot });

    const validation = await validateEvents(eventsRoot);
    expect(validation.errors).toEqual([]);
    expect(validation.events.at(-1)?.event.type).toBe("FeatureStatusChanged");
  });

// AC: AC-063
  it("uses an explicit UTC occurred-at value unchanged for every event", async () => {
    const store = await newStore("ordering-explicit-");
    const { eventsRoot, modelRoot } = store;
    await seedCapability(store);

    const occurredAt = "2026-06-01T10:00:00.000Z";
    const feature = await createFeature({
      capabilityId: "CAP-001",
      name: "F",
      description: "Feature.",
      requirementDescription: "R1",
      acceptanceCriterionTexts: ["A1", "A2"],
      occurredAt,
      eventsRoot,
      modelRoot,
    });

    const events = await eventsById(eventsRoot);
    expect(feature.eventIds.map((id) => events.get(id)!.occurred_at)).toEqual(feature.eventIds.map(() => occurredAt));
  });

// AC: AC-064
  it("orders sequence numbers numerically when timestamps are equal", async () => {
    const sameTime = "2026-06-01T09:00:00.000Z";
    expect(compareLoadedEvents(loaded("EVT-20260601-9999", sameTime), loaded("EVT-20260601-10000", sameTime))).toBeLessThan(0);
    expect(compareLoadedEvents(loaded("EVT-20260601-10000", sameTime), loaded("EVT-20260601-9999", sameTime))).toBeGreaterThan(0);

    // Compared as text, the capability (10000) would replay before the product (9999) and fail validation.
    const store = await newStore("ordering-numeric-sequence-");
    await writeEventFile(store.eventsRoot, {
      id: "EVT-20260601-9999",
      type: "ProductCreated",
      occurred_at: sameTime,
      actor: { type: "agent", id: "test" },
      payload: { product_id: "PROD-001", name: "P", description: "Product." },
    });
    await writeEventFile(store.eventsRoot, {
      id: "EVT-20260601-10000",
      type: "CapabilityAdded",
      occurred_at: sameTime,
      actor: { type: "agent", id: "test" },
      payload: { capability_id: "CAP-001", name: "C", description: "Capability." },
    });

    expect(await replayOrder(store.eventsRoot)).toEqual(["EVT-20260601-9999", "EVT-20260601-10000"]);
  });

// AC: AC-065
  it("replays events in timestamp order regardless of their ids and file names", async () => {
    const store = await newStore("ordering-timestamp-first-");
    // Ids and file names are in the opposite order to the timestamps.
    await writeEventFile(store.eventsRoot, {
      id: "EVT-20260601-0002",
      type: "ProductCreated",
      occurred_at: "2026-06-01T09:00:00.000Z",
      actor: { type: "agent", id: "test" },
      payload: { product_id: "PROD-001", name: "P", description: "Product." },
    });
    await writeEventFile(store.eventsRoot, {
      id: "EVT-20260601-0001",
      type: "CapabilityAdded",
      occurred_at: "2026-06-01T09:00:01Z",
      actor: { type: "agent", id: "test" },
      payload: { capability_id: "CAP-001", name: "C", description: "Capability." },
    });

    expect(await replayOrder(store.eventsRoot)).toEqual(["EVT-20260601-0002", "EVT-20260601-0001"]);
    const summary = await projectModel(store.eventsRoot, store.modelRoot);
    expect(summary).toMatchObject({ capabilityCount: 1, lastEventId: "EVT-20260601-0001" });
  });

// AC: AC-066
  it("rejects event files whose occurred_at is not a UTC timestamp", async () => {
    for (const occurredAt of ["2026-06-01T10:00:00+01:00", "2026-06-01T10:00:00"]) {
      const store = await newStore("ordering-non-utc-file-");
      await writeEventFile(store.eventsRoot, {
        id: "EVT-20260601-0001",
        type: "ProductCreated",
        occurred_at: occurredAt,
        actor: { type: "agent", id: "test" },
        payload: { product_id: "PROD-001", name: "P", description: "Product." },
      });

      const validation = await validateEvents(store.eventsRoot);
      expect(validation.errors.some((error) => /occurred_at: .*UTC timestamp ending in Z/.test(error.message)), occurredAt).toBe(true);
    }
  });

// AC: AC-067
  it("rejects a non-UTC occurred-at option in every command without writing any events", async () => {
    const store = await newStore("ordering-non-utc-option-");
    const { eventsRoot, modelRoot } = store;
    const invalid = "2026-06-01T11:00:00+01:00";
    const emptyStore = await newStore("ordering-non-utc-option-empty-");

    await expect(
      createProduct({ name: "P", description: "P", occurredAt: invalid, eventsRoot: emptyStore.eventsRoot, modelRoot: emptyStore.modelRoot }),
    ).rejects.toThrow(/UTC timestamp ending in Z/);

    await seedCapability(store);
    await createFeature({
      capabilityId: "CAP-001",
      name: "F",
      description: "Feature.",
      requirementDescription: "R1",
      acceptanceCriterionTexts: ["A1"],
      occurredAt: "2026-06-01T09:02:00.000Z",
      eventsRoot,
      modelRoot,
    });
    const testFile = await writeSampleTestFile(store);
    const originalTestSource = await readFile(testFile, "utf8");
    const before = await eventFileCount(eventsRoot);

    const attempts: Array<[string, () => Promise<unknown>]> = [
      ["create-capability", () => createCapability({ name: "C2", description: "C2", occurredAt: invalid, eventsRoot, modelRoot })],
      ["create-feature", () => createFeature({ capabilityId: "CAP-001", name: "F2", description: "F2", requirementDescription: "R", acceptanceCriterionTexts: ["A"], occurredAt: invalid, eventsRoot, modelRoot })],
      ["create-requirement", () => createRequirement({ featureId: "FEAT-001", description: "R", acceptanceCriterionTexts: ["A"], occurredAt: invalid, eventsRoot, modelRoot })],
      ["create-test", () => createTest({ acceptanceCriterionIds: ["AC-001"], filePath: testFile, testName: "covers both criteria", occurredAt: invalid, eventsRoot, modelRoot })],
      ["change-acceptance-criterion", () => changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: "A1 refined", occurredAt: invalid, eventsRoot, modelRoot })],
      ["set-feature-status", () => setFeatureStatus({ featureId: "FEAT-001", status: "defining", occurredAt: invalid, eventsRoot, modelRoot })],
      ["set-capability-status", () => setCapabilityStatus({ capabilityId: "CAP-001", status: "shaping", occurredAt: "2026-06-01T11:00:00", eventsRoot, modelRoot })],
    ];
    for (const [command, attempt] of attempts) {
      await expect(attempt(), command).rejects.toThrow(/UTC timestamp ending in Z/);
    }

    expect(await eventFileCount(eventsRoot)).toBe(before);
    expect(await readFile(testFile, "utf8")).toBe(originalTestSource);
    expect((await validateEvents(eventsRoot)).errors).toEqual([]);
  });
});








