// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdir, rm, writeFile } from "node:fs/promises";
import { refuseIfDeprecated } from "../domain/deprecation.js";
import path from "node:path";
import YAML from "yaml";
import { replayEvents } from "../projection/replay.js";
import { DEFAULT_MODEL_ROOT, projectModel } from "../projection/projectModel.js";
import { notifyEventsAppended } from "../notifications/publish.js";
import { nextEventId } from "../util/ids.js";
import { slugify } from "../util/slug.js";
import { allocateOccurredAt } from "../util/eventTime.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";
import type { ProductEvent } from "../schemas/events.js";
import { buildConcurrencyMetadata, currentEntityPrecondition } from "./concurrency.js";
import { normaliseExcludedPlatforms } from "./excludedPlatforms.js";
import { EVENT_FORMAT_VERSION } from "../schemas/events.js";
import { invalidateResults } from "./invalidateResults.js";

export type ChangeTestOptions = {
  testId: string;
  /** The new description. Omit to keep the current one. */
  description?: string;
  /** Replaces the platforms the scenario does not apply to; an empty list makes it apply to every platform. Omit to keep them. */
  excludedPlatforms?: string[];
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  /** Where to record that a reworded scenario's results no longer count. Defaults to the repository's configured test-events folder. */
  testEventsDir?: string;
  occurredAt?: string;
};

export type ChangeTestResult = {
  testId: string;
  eventId: string;
  file: string;
  /** The scenario, when it was reworded: its results no longer count until it runs again. Empty when only its platforms changed. */
  invalidatedTestIds: string[];
};

/**
 * Changes what an existing test scenario describes, the platforms it does not
 * apply to, or both. Its TEST id, and so the test code that refers to it, stay the same.
 */
export async function changeTest(options: ChangeTestOptions): Promise<ChangeTestResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const actorType = options.actorType ?? "agent";
  const actorId = options.actorId ?? "test_agent";
  const description = options.description?.trim();
  const excludedPlatforms = options.excludedPlatforms === undefined ? undefined : normaliseExcludedPlatforms(options.excludedPlatforms);
  if (description === undefined && excludedPlatforms === undefined) {
    throw new Error("Give a new description, excluded platforms, or both");
  }
  const validation = await validateEvents(eventsRoot);

  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot change test because the current event stream is invalid:\n${details}`);
  }

  const state = replayEvents(validation.events);
  const test = state.tests.get(options.testId);
  if (!test) {
    throw new Error(`Test '${options.testId}' does not exist`);
  }
  refuseIfDeprecated(state, "test", options.testId, "it cannot be changed");
  if (description !== undefined && description.length === 0) {
    throw new Error("A test scenario description cannot be empty");
  }
  const sameDescription = description === undefined || test.description === description;
  const current = [...(test.excludedPlatforms ?? [])].sort().join(",");
  const sameExclusions = excludedPlatforms === undefined || [...excludedPlatforms].sort().join(",") === current;
  if (sameDescription && sameExclusions) {
    throw new Error(`Test '${test.id}' already has this description and these excluded platforms`);
  }

  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = buildSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([currentEntityPrecondition(state, "test", test.id)]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "TestChanged",
    occurred_at: occurredAt,
    actor: { type: actorType, id: actorId },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: {
      test_id: test.id,
      ...(description !== undefined && !sameDescription ? { description } : {}),
      ...(excludedPlatforms !== undefined && !sameExclusions ? { excluded_platforms: excludedPlatforms } : {}),
    },
  };

  const file = buildEventFilePath(eventsRoot, event);

  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);
    // A reworded scenario's results proved the old wording, so they stop counting until it runs again.
    const invalidatedTestIds = invalidateResults({
      eventsRoot,
      testEventsDir: options.testEventsDir,
      testIds: "description" in event.payload ? [test.id] : [],
      productEventId: event.id,
      at: event.occurred_at,
    });

    return { testId: test.id, eventId: event.id, file, invalidatedTestIds };
  } catch (error) {
    await rm(file, { force: true });
    await projectModel(eventsRoot, modelRoot).catch(() => undefined);
    throw error;
  }
}

function buildSource(changeProposalId?: string, conversationId?: string) {
  const source = {
    ...(changeProposalId ? { change_proposal_id: changeProposalId } : {}),
    ...(conversationId ? { conversation_id: conversationId } : {}),
  };

  return Object.keys(source).length > 0 ? source : undefined;
}

function buildEventFilePath(eventsRoot: string, event: ProductEvent): string {
  const [year, month, day] = event.occurred_at.slice(0, 10).split("-");
  const typeSlug = slugify(event.type.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));
  return path.join(eventsRoot, year, month, day, `${event.id}-${typeSlug}.yaml`);
}
