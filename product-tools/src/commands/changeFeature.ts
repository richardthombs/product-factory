// SPDX-License-Identifier: GPL-3.0-or-later
import { replayEvents } from "../projection/replay.js";
import { DEFAULT_MODEL_ROOT } from "../projection/projectModel.js";
import { nextEventId } from "../util/ids.js";
import { allocateOccurredAt } from "../util/eventTime.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";
import { EVENT_FORMAT_VERSION, type ProductEvent } from "../schemas/events.js";
import { buildConcurrencyMetadata, currentEntityPrecondition } from "./concurrency.js";
import { appendEvent, changedNameAndDescription, eventSource, type NewNameAndDescription } from "./nameAndDescription.js";

type EventWriterOptions = {
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

async function currentState(eventsRoot: string) {
  const validation = await validateEvents(eventsRoot);
  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot change feature because the current event stream is invalid:\n${details}`);
  }
  return { validation, state: replayEvents(validation.events) };
}

export type ChangeFeatureOptions = NewNameAndDescription & EventWriterOptions & {
  featureId: string;
};

export type ChangeFeatureResult = {
  featureId: string;
  eventId: string;
  file: string;
};

/** Changes a feature's name, its description, or both, keeping its ID and history. */
export async function changeFeature(options: ChangeFeatureOptions): Promise<ChangeFeatureResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const { validation, state } = await currentState(eventsRoot);
  const feature = state.features.get(options.featureId);
  if (!feature) {
    throw new Error(`Feature '${options.featureId}' does not exist`);
  }
  const changed = changedNameAndDescription(feature, options, feature.id);

  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = eventSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([currentEntityPrecondition(state, "feature", feature.id)]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "FeatureChanged",
    occurred_at: occurredAt,
    actor: { type: options.actorType ?? "agent", id: options.actorId ?? "feature_specifier" },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: { feature_id: feature.id, ...changed },
  };

  const file = await appendEvent(eventsRoot, modelRoot, event);
  return { featureId: feature.id, eventId: event.id, file };
}
