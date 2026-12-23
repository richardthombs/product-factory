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
import { invalidateResults, liveTestsOf } from "./invalidateResults.js";

export type ChangeAcceptanceCriterionOptions = {
  acceptanceCriterionId: string;
  text: string;
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  /** Where to record that the criterion's test results no longer count. Defaults to the repository's configured test-events folder. */
  testEventsDir?: string;
  occurredAt?: string;
};

export type ChangeAcceptanceCriterionResult = {
  acceptanceCriterionId: string;
  eventId: string;
  file: string;
  /** The criterion's scenarios whose results no longer count until they run again. */
  invalidatedTestIds: string[];
};

export async function changeAcceptanceCriterion(options: ChangeAcceptanceCriterionOptions): Promise<ChangeAcceptanceCriterionResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  const actorType = options.actorType ?? "agent";
  const actorId = options.actorId ?? "requirement_analyst";
  const validation = await validateEvents(eventsRoot);

  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot change acceptance criterion because the current event stream is invalid:\n${details}`);
  }

  const state = replayEvents(validation.events);
  const acceptanceCriterion = state.acceptanceCriteria.get(options.acceptanceCriterionId);
  if (!acceptanceCriterion) {
    throw new Error(`Acceptance criterion '${options.acceptanceCriterionId}' does not exist`);
  }
  refuseIfDeprecated(state, "acceptance_criterion", options.acceptanceCriterionId, "it cannot be changed");

  const occurredAt = allocateOccurredAt(validation.events, options.occurredAt);

  const source = buildSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata([
    currentEntityPrecondition(state, "acceptance_criterion", acceptanceCriterion.id),
  ]);
  const event: ProductEvent = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(validation.events, occurredAt),
    type: "AcceptanceCriterionChanged",
    occurred_at: occurredAt,
    actor: { type: actorType, id: actorId },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: {
      acceptance_criterion_id: acceptanceCriterion.id,
      text: options.text,
    },
  };

  const file = buildEventFilePath(eventsRoot, event);

  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);
    // Its scenarios proved the old wording, so their results stop counting until they run again.
    const invalidatedTestIds = invalidateResults({
      eventsRoot,
      testEventsDir: options.testEventsDir,
      testIds: liveTestsOf(state, acceptanceCriterion.id),
      productEventId: event.id,
      at: event.occurred_at,
    });

    return {
      acceptanceCriterionId: acceptanceCriterion.id,
      eventId: event.id,
      file,
      invalidatedTestIds,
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
