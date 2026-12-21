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
import { EVENT_FORMAT_VERSION } from "../schemas/events.js";

export type MoveAcceptanceCriterionOptions = {
  acceptanceCriterionId: string;
  requirementId: string;
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

export type MoveAcceptanceCriterionResult = {
  acceptanceCriterionId: string;
  fromRequirementId: string;
  requirementId: string;
  eventId: string;
  file: string;
};

/**
 * Moves an acceptance criterion, with its test scenarios, to another requirement.
 * Every id stays the same; only the requirement the acceptance criterion belongs to changes.
 */
export async function moveAcceptanceCriterion(options: MoveAcceptanceCriterionOptions): Promise<MoveAcceptanceCriterionResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const actorType = options.actorType ?? "agent";
  const actorId = options.actorId ?? "product_model_steward";
  const validation = await validateEvents(eventsRoot);

  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot move acceptance criterion because the current event stream is invalid:\n${details}`);
  }

  const state = replayEvents(validation.events);
  const acceptanceCriterion = state.acceptanceCriteria.get(options.acceptanceCriterionId);
  if (!acceptanceCriterion) {
    throw new Error(`Acceptance criterion '${options.acceptanceCriterionId}' does not exist`);
  }
  refuseIfDeprecated(state, "acceptance_criterion", acceptanceCriterion.id, "it cannot be moved");

  const requirement = state.requirements.get(options.requirementId);
  if (!requirement) {
    throw new Error(`Requirement '${options.requirementId}' does not exist`);
  }
  if (acceptanceCriterion.requirementId === requirement.id) {
    throw new Error(`Acceptance criterion '${acceptanceCriterion.id}' is already in requirement '${requirement.id}'`);
  }
  refuseIfDeprecated(state, "requirement", requirement.id, "nothing can be moved beneath it");
  const fromRequirementId = acceptanceCriterion.requirementId;

  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = buildSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([
    currentEntityPrecondition(state, "acceptance_criterion", acceptanceCriterion.id),
    currentEntityPrecondition(state, "requirement", fromRequirementId),
    currentEntityPrecondition(state, "requirement", requirement.id),
  ]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "AcceptanceCriterionMovedToRequirement",
    occurred_at: occurredAt,
    actor: { type: actorType, id: actorId },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: {
      acceptance_criterion_id: acceptanceCriterion.id,
      requirement_id: requirement.id,
    },
  };

  const file = buildEventFilePath(eventsRoot, event);

  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);

    return { acceptanceCriterionId: acceptanceCriterion.id, fromRequirementId, requirementId: requirement.id, eventId: event.id, file };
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
