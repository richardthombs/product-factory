// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { replayEvents } from "../projection/replay.js";
import { buildConcurrencyMetadata, currentEntityPrecondition } from "./concurrency.js";
import { DEFAULT_MODEL_ROOT, projectModel } from "../projection/projectModel.js";
import { notifyEventsAppended } from "../notifications/publish.js";
import { nextEntityId, nextEventId } from "../util/ids.js";
import { slugify } from "../util/slug.js";
import { allocateOccurredAt } from "../util/eventTime.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";
import type { ProductEvent } from "../schemas/events.js";
import type { LoadedEvent } from "../validation/types.js";
import { EVENT_FORMAT_VERSION } from "../schemas/events.js";

export type CreateFeatureOptions = {
  capabilityId: string;
  name: string;
  description: string;
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

export type CreateFeatureResult = {
  featureId: string;
  eventId: string;
  file: string;
};

/** Adds a feature, with no requirements, to an existing capability. */

export async function createFeature(options: CreateFeatureOptions): Promise<CreateFeatureResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const actorType = options.actorType ?? "agent";
  const actorId = options.actorId ?? "feature_specifier";
  const validation = await validateEvents(eventsRoot);

  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot create feature because the current event stream is invalid:\n${details}`);
  }

  const state = replayEvents(validation.events);
  const capability = state.capabilities.get(options.capabilityId);
  if (!capability) {
    throw new Error(`Capability '${options.capabilityId}' does not exist`);
  }

  const featureId = nextEntityId(
    "FEAT",
    validation.events
      .filter((loaded): loaded is LoadedEvent & { event: Extract<ProductEvent, { type: "FeatureAdded" }> } => loaded.event.type === "FeatureAdded")
      .map(({ event }) => event.payload.feature_id),
  );
  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = buildSource(options.changeProposalId, options.conversationId);
  const featureAddedMetadata = buildConcurrencyMetadata([
    currentEntityPrecondition(state, "capability", capability.id),
  ]);

  const event: ProductEvent = {
      format_version: EVENT_FORMAT_VERSION,
      id: nextEventId(validation.events, occurredAt),
      type: "FeatureAdded",
      occurred_at: occurredAt,
      actor: { type: actorType, id: actorId },
      ...(source ? { source } : {}),
      ...(featureAddedMetadata ? { metadata: featureAddedMetadata } : {}),
      payload: {
        feature_id: featureId,
        capability_id: capability.id,
        name: options.name,
        description: options.description,
      },
  };

  const file = buildEventFilePath(eventsRoot, event);
  let written = false;

  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    written = true;

    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);

    return { featureId, eventId: event.id, file };
  } catch (error) {
    if (written) {
      await rm(file, { force: true });
      await projectModel(eventsRoot, modelRoot).catch(() => undefined);
    }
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
  const date = event.occurred_at.slice(0, 10).split("-");
  const typeSlug = slugify(event.type.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));
  return path.join(eventsRoot, date[0], date[1], date[2], `${event.id}-${typeSlug}.yaml`);
}
