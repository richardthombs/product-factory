// SPDX-License-Identifier: GPL-3.0-or-later
import { DEPRECATABLE_LABELS, refuseIfDeprecated, type DeprecatableKind } from "../domain/deprecation.js";
import { replayEvents } from "../projection/replay.js";
import { DEFAULT_MODEL_ROOT } from "../projection/projectModel.js";
import { EVENT_FORMAT_VERSION, type ProductEvent } from "../schemas/events.js";
import { allocateOccurredAt } from "../util/eventTime.js";
import { nextEventId } from "../util/ids.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";
import { buildConcurrencyMetadata, currentEntityPrecondition } from "./concurrency.js";
import { appendEvent, eventSource } from "./nameAndDescription.js";

export type DeprecateOptions = {
  reason: string;
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

export type DeprecateResult = {
  id: string;
  eventId: string;
  file: string;
};

/** Marks a requirement as deprecated with a reason. It and its history are kept, but it no longer counts. */
export function deprecateRequirement(options: DeprecateOptions & { requirementId: string }): Promise<DeprecateResult> {
  return deprecate("requirement", options.requirementId, options);
}

/** Marks an acceptance criterion as deprecated with a reason. It and its history are kept, but it no longer counts. */
export function deprecateAcceptanceCriterion(options: DeprecateOptions & { acceptanceCriterionId: string }): Promise<DeprecateResult> {
  return deprecate("acceptance_criterion", options.acceptanceCriterionId, options);
}

/** Marks a test scenario as deprecated with a reason. It and its history are kept, but it no longer counts. */
export function deprecateTest(options: DeprecateOptions & { testId: string }): Promise<DeprecateResult> {
  return deprecate("test", options.testId, options);
}

async function deprecate(kind: DeprecatableKind, id: string, options: DeprecateOptions): Promise<DeprecateResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const label = DEPRECATABLE_LABELS[kind];
  const reason = options.reason.trim();
  if (reason === "") {
    throw new Error("Give the reason for the deprecation with --reason");
  }

  const validation = await validateEvents(eventsRoot);
  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot deprecate ${label.toLowerCase()} because the current event stream is invalid:\n${details}`);
  }
  const state = replayEvents(validation.events);
  const exists = kind === "requirement" ? state.requirements.has(id) : kind === "acceptance_criterion" ? state.acceptanceCriteria.has(id) : state.tests.has(id);
  if (!exists) {
    throw new Error(`${label} '${id}' does not exist`);
  }
  refuseIfDeprecated(state, kind, id, "it is already deprecated");

  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = eventSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([currentEntityPrecondition(state, kind, id)]);
  const envelope = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    occurred_at: occurredAt,
    actor: { type: options.actorType ?? "agent", id: options.actorId ?? "product_model_steward" },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
  };
  const event: ProductEvent = kind === "requirement"
    ? { ...envelope, type: "RequirementDeprecated", payload: { requirement_id: id, reason } }
    : kind === "acceptance_criterion"
      ? { ...envelope, type: "AcceptanceCriterionDeprecated", payload: { acceptance_criterion_id: id, reason } }
      : { ...envelope, type: "TestDeprecated", payload: { test_id: id, reason } };

  const file = await appendEvent(eventsRoot, modelRoot, event);
  return { id, eventId: event.id, file };
}
