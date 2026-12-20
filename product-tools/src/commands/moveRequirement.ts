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

export type MoveRequirementOptions = {
  requirementId: string;
  featureId: string;
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

export type MoveRequirementResult = {
  requirementId: string;
  fromFeatureId: string;
  featureId: string;
  eventId: string;
  file: string;
};

/**
 * Moves a requirement, with its acceptance criteria and their test scenarios, to another feature.
 * Every id stays the same; only the feature the requirement belongs to changes.
 */
export async function moveRequirement(options: MoveRequirementOptions): Promise<MoveRequirementResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const actorType = options.actorType ?? "agent";
  const actorId = options.actorId ?? "product_model_steward";
  const validation = await validateEvents(eventsRoot);

  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot move requirement because the current event stream is invalid:\n${details}`);
  }

  const state = replayEvents(validation.events);
  const requirement = state.requirements.get(options.requirementId);
  if (!requirement) {
    throw new Error(`Requirement '${options.requirementId}' does not exist`);
  }
  refuseIfDeprecated(state, "requirement", options.requirementId, "it cannot be moved");

  const feature = state.features.get(options.featureId);
  if (!feature) {
    throw new Error(`Feature '${options.featureId}' does not exist`);
  }

  if (requirement.featureId === feature.id) {
    throw new Error(`Requirement '${requirement.id}' is already in feature '${feature.id}'`);
  }
  const fromFeatureId = requirement.featureId;

  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);

  const source = buildSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([
    currentEntityPrecondition(state, "requirement", requirement.id),
    currentEntityPrecondition(state, "feature", fromFeatureId),
    currentEntityPrecondition(state, "feature", feature.id),
  ]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "RequirementMovedToFeature",
    occurred_at: occurredAt,
    actor: { type: actorType, id: actorId },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: {
      requirement_id: requirement.id,
      feature_id: feature.id,
    },
  };

  const file = buildEventFilePath(eventsRoot, event);

  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);

    return {
      requirementId: requirement.id,
      fromFeatureId,
      featureId: feature.id,
      eventId: event.id,
      file,
    };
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
