import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { startReviewServer } from "../../product-ui/src/server/reviewServer.js";
import { projectModel } from "../src/projection/projectModel.js";
import { EVENT_FORMAT_VERSION, EVENT_TYPES, eventFormatVersion } from "../src/schemas/events.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { runTool, snapshotFiles } from "./helpers/cli.js";
import { createSampleEventStore, type SampleEventStore } from "./helpers/sampleEventStore.js";

// The one sample event written by hand, in the shape TestCreated had before scenarios had descriptions.
const HAND_WRITTEN_EVENT = "EVT-20260601-0025";
const SLOW = 180_000;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function sampleStore(): Promise<SampleEventStore> {
  const store = await createSampleEventStore("event-format-");
  cleanups.push(() => rm(store.root, { recursive: true, force: true }));
  return store;
}

/** Adds an event file after the sample store's last event. */
async function addEvent(store: SampleEventStore, fileName: string, event: object): Promise<void> {
  await writeFile(path.join(store.eventsRoot, "2026", "06", "01", fileName), YAML.stringify(event), "utf8");
}

const later = { occurred_at: "2026-06-01T10:00:00.000Z", actor: { type: "agent", id: "newer-release" } };

describe("event format version", () => {
  it("records the current event format version in every event each command writes [TEST-195]", async () => {
    const store = await sampleStore();
    const { events, errors } = await validateEvents(store.eventsRoot);
    expect(errors).toEqual([]);

    const written = events.filter(({ event }) => event.id !== HAND_WRITTEN_EVENT);
    // The sample store runs every command that writes events, so together they write every event type.
    expect(new Set(written.map(({ event }) => event.type))).toEqual(new Set(EVENT_TYPES));
    for (const { path: file, event } of written) {
      expect(event.format_version, file).toBe(EVENT_FORMAT_VERSION);
      expect((await readFile(file, "utf8")).startsWith(`format_version: ${EVENT_FORMAT_VERSION}\n`), file).toBe(true);
    }
  });

  it("accepts events that record no format version as version 1 without rewriting them [TEST-196]", async () => {
    const store = await sampleStore();
    // Remove the field from every event, as if an earlier release had written them all.
    const files = (await validateEvents(store.eventsRoot)).events.map(({ path: file }) => file);
    for (const file of files) {
      const content = await readFile(file, "utf8");
      await writeFile(file, content.replace(/^format_version: \d+\n/m, ""), "utf8");
    }
    const before = await snapshotFiles(store.eventsRoot);
    expect([...before.values()].some((content) => content.includes("format_version"))).toBe(false);

    const { events, errors } = await validateEvents(store.eventsRoot);
    expect(errors).toEqual([]);
    expect(events).toHaveLength(files.length);
    expect(events.every(({ event }) => event.format_version === undefined && eventFormatVersion(event) === 1)).toBe(true);
    await projectModel(store.eventsRoot, path.join(store.root, "projected"));

    expect(await snapshotFiles(store.eventsRoot)).toEqual(before);
  });

  it(
    "stops every command, and shows the problem in the review UI, when an event has a type this release does not know [TEST-188]",
    async () => {
      const store = await sampleStore();
      await addEvent(store, "EVT-20260601-0027-feature-renamed.yaml", {
        format_version: 1,
        id: "EVT-20260601-0027",
        type: "FeatureRenamed",
        ...later,
        payload: { feature_id: "FEAT-001", name: "Renamed" },
      });
      const before = await snapshotFiles(store.root);

      const runs = {
        "validate-events": await runTool("validate-events", [], store.root),
        rebuild: await runTool("rebuild", [], store.root),
        "test-results": await runTool("test-results", [], store.root),
        "create-capability": await runTool("create-capability", ["--name", "Later", "--description", "Added later."], store.root),
      };
      for (const [command, run] of Object.entries(runs)) {
        const output = `${run.stdout}\n${run.stderr}`;
        expect(run.code, `${command}: ${output}`).not.toBe(0);
        expect(output, command).toContain("event type 'FeatureRenamed'");
        expect(output, command).toContain("Upgrade Product Factory");
      }
      expect(await snapshotFiles(store.root)).toEqual(before);

      const server = await startReviewServer({ eventsRoot: store.eventsRoot, port: 0, serveUi: false });
      cleanups.push(() => server.close());
      const response = (await (await fetch(new URL("/api/projection", server.url))).json()) as { status: string; errors?: Array<{ message: string }> };
      expect(response.status).toBe("invalid");
      expect(response.errors?.map((error) => error.message).join("\n")).toMatch(/event type 'FeatureRenamed'.*Upgrade Product Factory/);
    },
    SLOW,
  );

  it(
    "stops validate-events, naming the event and both versions, when an event has a newer format version [TEST-189]",
    async () => {
      const store = await sampleStore();
      await addEvent(store, "EVT-20260601-0027-capability-added.yaml", {
        format_version: EVENT_FORMAT_VERSION + 1,
        id: "EVT-20260601-0027",
        type: "CapabilityAdded",
        ...later,
        payload: { capability_id: "CAP-003", name: "Later", description: "Added by a newer release." },
      });

      const run = await runTool("validate-events", [], store.root);
      const output = `${run.stdout}\n${run.stderr}`;

      expect(run.code, output).not.toBe(0);
      expect(output).toContain("EVT-20260601-0027");
      expect(output).toContain(`uses event format version ${EVENT_FORMAT_VERSION + 1}`);
      expect(output).toContain(`supports event format versions up to ${EVENT_FORMAT_VERSION}`);
      expect(output).toContain("Upgrade Product Factory");
    },
    SLOW,
  );
});
