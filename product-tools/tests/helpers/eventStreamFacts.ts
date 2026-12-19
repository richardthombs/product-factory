import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import type { ProductEvent } from "../../src/schemas/events.js";
import { summarizeEvents } from "../../src/validation/validateEvents.js";

export type EventStreamFacts = {
  total: number;
  countsByType: Record<ProductEvent["type"], number>;
  lastEventId: string;
  lastOccurredAt: string;
  /** Ids of the events that name each test in their payload (TestCreated and TestChanged), oldest first. */
  testEventIds: Map<string, string[]>;
  /** Ids of the events whose payload names an entity in the given field, such as feature_id, oldest first. */
  eventIdsFor(payloadField: string, entityId: string): string[];
  /** Expected projection summary, derived from event counts. Valid while no event type removes entities. */
  expectedSummary: {
    eventCount: number;
    capabilityCount: number;
    featureCount: number;
    requirementCount: number;
    acceptanceCriterionCount: number;
    testCount: number;
    lastEventId: string;
    lastOccurredAt: string;
  };
};

/**
 * Reads the raw event files independently of the validation and projection
 * code, so tests over the repository's own event stream can check consistency
 * without hard-coding counts that change with every product event.
 */
export async function readEventStreamFacts(eventsRoot: string): Promise<EventStreamFacts> {
  const files = (await readdir(eventsRoot, { recursive: true }))
    .filter((file) => file.endsWith(".yaml") || file.endsWith(".yml"))
    .map((file) => path.join(eventsRoot, file));

  const events = await Promise.all(
    files.map(async (file) => YAML.parse(await readFile(file, "utf8")) as { id: string; type: ProductEvent["type"]; occurred_at: string; payload: Record<string, unknown> }),
  );

  const countsByType = summarizeEvents([]);
  for (const event of events) {
    countsByType[event.type] += 1;
  }

  // Ordered independently of the code under test: time as an instant, then numeric sequence number.
  const sequence = (id: string) => Number(/-(\d+)$/.exec(id)?.[1] ?? Number.NaN);
  const ordered = [...events].sort(
    (a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || sequence(a.id) - sequence(b.id) || a.id.localeCompare(b.id),
  );
  const last = ordered.at(-1);

  const testEventIds = new Map<string, string[]>();
  for (const event of ordered) {
    const testId = event.payload?.test_id;
    if (typeof testId === "string") {
      testEventIds.set(testId, [...(testEventIds.get(testId) ?? []), event.id]);
    }
  }
  if (!last) {
    throw new Error(`No events found under ${eventsRoot}`);
  }

  return {
    total: events.length,
    countsByType,
    lastEventId: last.id,
    lastOccurredAt: last.occurred_at,
    testEventIds,
    eventIdsFor: (payloadField, entityId) =>
      ordered.filter((event) => event.payload?.[payloadField] === entityId).map((event) => event.id),
    expectedSummary: {
      eventCount: events.length,
      capabilityCount: countsByType.CapabilityAdded,
      featureCount: countsByType.FeatureAdded,
      requirementCount: countsByType.RequirementAdded,
      acceptanceCriterionCount: countsByType.AcceptanceCriterionAdded,
      testCount: countsByType.TestCreated,
      lastEventId: last.id,
      lastOccurredAt: last.occurred_at,
    },
  };
}
