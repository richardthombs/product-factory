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
import { EVENT_FORMAT_VERSION, type ProductEvent } from "../schemas/events.js";
import { buildConcurrencyMetadata, currentEntityPrecondition } from "./concurrency.js";

export type CreateAcceptanceCriterionOptions = {
  requirementId: string;
  /** The criterion, usually in Given, when, then form. */
  text: string;
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

export type CreateAcceptanceCriterionResult = {
  acceptanceCriterionId: string;
  requirementId: string;
  eventId: string;
  file: string;
};

/**
 * Adds one acceptance criterion to an existing requirement. The event records the
 * requirement's current revision, so reconcile-events reports the addition as stale
 * if the requirement changes on the base branch first.
 */
export async function createAcceptanceCriterion(options: CreateAcceptanceCriterionOptions): Promise<CreateAcceptanceCriterionResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const actorType = options.actorType ?? "agent";
  const actorId = options.actorId ?? "requirement_analyst";
  const text = options.text.trim();
  const validation = await validateEvents(eventsRoot);

  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot create acceptance criterion because the current event stream is invalid:\n${details}`);
  }
  if (text.length === 0) {
    throw new Error("An acceptance criterion's text is required");
  }

  const state = replayEvents(validation.events);
  const requirement = state.requirements.get(options.requirementId);
  if (!requirement) {
    throw new Error(`Requirement '${options.requirementId}' does not exist`);
  }
  refuseIfDeprecated(state, "requirement", options.requirementId, "no acceptance criterion can be added beneath it");
  // Running the same command twice would otherwise add the same criterion twice.
  const duplicate = [...state.acceptanceCriteria.values()].find((criterion) => criterion.requirementId === requirement.id && criterion.text === text);
  if (duplicate) {
    throw new Error(`Acceptance criterion '${duplicate.id}' of '${requirement.id}' already has this text`);
  }

  const acceptanceCriterionId = nextEntityId("AC", [...state.acceptanceCriteria.keys()]);
  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = buildSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([currentEntityPrecondition(state, "requirement", requirement.id)]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "AcceptanceCriterionAdded",
    occurred_at: occurredAt,
    actor: { type: actorType, id: actorId },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: {
      acceptance_criterion_id: acceptanceCriterionId,
      requirement_id: requirement.id,
      text,
    },
  };

  const file = buildEventFilePath(eventsRoot, event);

  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);

    return { acceptanceCriterionId, requirementId: requirement.id, eventId: event.id, file };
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
