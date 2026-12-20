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
    throw new Error(`Cannot change the product because the current event stream is invalid:\n${details}`);
  }
  return { validation, state: replayEvents(validation.events) };
}

export type ChangeProductOptions = NewNameAndDescription & EventWriterOptions;

export type ChangeProductResult = {
  productId: string;
  eventId: string;
  file: string;
};

/** Changes the product's name, its description, or both, keeping its ID and history. */
export async function changeProduct(options: ChangeProductOptions): Promise<ChangeProductResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const { validation, state } = await currentState(eventsRoot);
  const product = state.product;
  if (!product) {
    throw new Error("There is no product to change; create it first with create-product");
  }
  const changed = changedNameAndDescription(product, options, "the product");

  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);
  const source = eventSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([currentEntityPrecondition(state, "product", product.id)]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "ProductChanged",
    occurred_at: occurredAt,
    actor: { type: options.actorType ?? "agent", id: options.actorId ?? "product_model_steward" },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: { product_id: product.id, ...changed },
  };

  const file = await appendEvent(eventsRoot, modelRoot, event);
  return { productId: product.id, eventId: event.id, file };
}
