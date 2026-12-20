// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdir, rm, writeFile } from "node:fs/promises";
import { refuseIfDeprecated } from "../domain/deprecation.js";
import path from "node:path";
import YAML from "yaml";
import { replayEvents } from "../projection/replay.js";
import { DEFAULT_MODEL_ROOT, projectModel } from "../projection/projectModel.js";
import { notifyEventsAppended } from "../notifications/publish.js";
import { nextEntityId, nextEventId } from "../util/ids.js";
import { slugify } from "../util/slug.js";
import { allocateOccurredAt } from "../util/eventTime.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";
import type { ProductEvent } from "../schemas/events.js";
import { buildConcurrencyMetadata, currentEntityPrecondition } from "./concurrency.js";
import { normaliseExcludedPlatforms } from "./excludedPlatforms.js";
import { EVENT_FORMAT_VERSION } from "../schemas/events.js";

export type CreateTestOptions = {
  acceptanceCriterionId: string;
  /** What the test scenario checks. The test code refers to the scenario by its TEST id. */
  description: string;
  /** Platforms the scenario does not apply to, such as windows. Omit when it applies to every platform. */
  excludedPlatforms?: string[];
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

export type CreateTestResult = {
  testId: string;
  acceptanceCriterionId: string;
  description: string;
  eventId: string;
  file: string;
};

/**
 * Records a test scenario for one acceptance criterion. It never reads or changes source code:
 * test code marks itself with the TEST id and reports its results separately.
 */
export async function createTest(options: CreateTestOptions): Promise<CreateTestResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const actorType = options.actorType ?? "agent";
  const actorId = options.actorId ?? "test_agent";
  const description = options.description.trim();
  const validation = await validateEvents(eventsRoot);

  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot create test because the current event stream is invalid:\n${details}`);
  }

  if (description.length === 0) {
    throw new Error("A test scenario description is required");
  }
  const excludedPlatforms = normaliseExcludedPlatforms(options.excludedPlatforms ?? []);

  const state = replayEvents(validation.events);
  const acceptanceCriterion = state.acceptanceCriteria.get(options.acceptanceCriterionId);
  if (!acceptanceCriterion) {
    throw new Error(`Acceptance criterion '${options.acceptanceCriterionId}' does not exist`);
  }
  refuseIfDeprecated(state, "acceptance_criterion", options.acceptanceCriterionId, "no test scenario can be added beneath it");

  const duplicate = [...state.tests.values()].find(
    (test) => test.acceptanceCriterionId === acceptanceCriterion.id && test.description === description,
  );
  if (duplicate) {
    throw new Error(`Test '${duplicate.id}' already describes this scenario for '${acceptanceCriterion.id}'`);
  }

  const testId = nextEntityId("TEST", [...state.tests.keys()]);
  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = buildSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([
    currentEntityPrecondition(state, "acceptance_criterion", acceptanceCriterion.id),
  ]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "TestCreated",
    occurred_at: occurredAt,
    actor: { type: actorType, id: actorId },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: {
      test_id: testId,
      acceptance_criterion_id: acceptanceCriterion.id,
      description,
      ...(excludedPlatforms.length > 0 ? { excluded_platforms: excludedPlatforms } : {}),
    },
  };

  const file = buildEventFilePath(eventsRoot, event);

  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);

    return { testId, acceptanceCriterionId: acceptanceCriterion.id, description, eventId: event.id, file };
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
