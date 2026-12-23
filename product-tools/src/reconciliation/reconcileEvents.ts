// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { getCurrentBranchName, loadGitBranchEvents, resolveGitRevision } from "../delta/gitEvents.js";
import { createReplay, getEntityRevision, replayEvents } from "../projection/replay.js";
import { compareLoadedEvents, validateEvents, validateLoadedEvents } from "../validation/validateEvents.js";
import type { LoadedEvent } from "../validation/types.js";
import type { ProductModelState } from "../projection/types.js";
import type { ConcurrencyPrecondition } from "../schemas/events.js";
import type { ReconcileEventsOptions, ReconciliationConflict, ReconciliationReport, RuleConflict } from "./types.js";
import { planningRuleBroken } from "../domain/workPackages.js";

export async function reconcileEvents(options: ReconcileEventsOptions): Promise<ReconciliationReport> {
  const cwd = options.cwd ?? process.cwd();
  const eventsRoot = path.resolve(cwd, options.eventsRoot ?? "product-events");
  const currentValidation = await validateEvents(eventsRoot);
  if (currentValidation.errors.length > 0) {
    const details = currentValidation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Current branch events are invalid:\n${details}`);
  }

  const baseLoadedEvents = await loadGitBranchEvents(options.baseBranch, eventsRoot, cwd);
  // A base branch without product events yet, such as a new repository's first push, has nothing to conflict with.
  const baseValidation = baseLoadedEvents.length === 0
    ? { events: [] as LoadedEvent[], errors: [] }
    : await validateLoadedEvents(baseLoadedEvents, `${options.baseBranch}:${eventsRoot}`);
  if (baseValidation.errors.length > 0) {
    const details = baseValidation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Base branch events are invalid:\n${details}`);
  }

  const currentState = replayEvents(currentValidation.events);
  const result = reconcileLoadedEvents(baseValidation.events, currentValidation.events, cwd);

  return {
    base_branch: options.baseBranch,
    current_branch: await getCurrentBranchName(cwd),
    base_commit: await resolveGitRevision(options.baseBranch, cwd),
    product_id: currentState.product.id,
    events_root: path.relative(cwd, eventsRoot).replaceAll("\\", "/") || "product-events",
    base_event_count: baseValidation.events.length,
    current_event_count: currentValidation.events.length,
    ...result,
  };
}

/** What checking a branch's events against a base branch's found, without the names of the branches. */
export type LoadedReconciliation = Pick<
  ReconciliationReport,
  "branch_only_event_count" | "checked_event_count" | "clean_event_count" | "conflicting_event_count" | "status" | "clean_event_ids" | "conflicts" | "next_action"
>;

/**
 * Checks the events in `currentEvents` and not in `baseEvents`, in replay
 * order, against the base events and those before them: each event's
 * expected revisions, then the planning rules. Stops at the first event that
 * conflicts. File paths are reported relative to `cwd`.
 */
export function reconcileLoadedEvents(baseEvents: LoadedEvent[], currentEvents: LoadedEvent[], cwd: string): LoadedReconciliation {
  const baseState = baseEvents.length > 0 ? replayEvents(baseEvents) : null;
  const baseEventIds = new Set(baseEvents.map(({ event }) => event.id));
  const branchOnlyEvents = currentEvents
    .filter(({ event }) => !baseEventIds.has(event.id))
    .sort(compareLoadedEvents);

  // Applied one event at a time on top of the base, rather than replayed from the start for each.
  const replay = createReplay(baseEvents);
  const cleanEventIds: string[] = [];
  const conflicts: ReconciliationConflict[] = [];
  let checkedEventCount = 0;

  for (const loaded of branchOnlyEvents) {
    checkedEventCount += 1;
    const replayState = replay.state();
    const eventConflicts = reconcilePreconditions(loaded, replayState, baseState, cwd);
    const ruleConflict = eventConflicts.length === 0 && replayState ? reconcileRules(loaded, replayState, cwd) : null;
    if (ruleConflict) {
      eventConflicts.push(ruleConflict);
    }
    if (eventConflicts.length > 0) {
      conflicts.push(...eventConflicts);
      break;
    }

    replay.apply(loaded);
    cleanEventIds.push(loaded.event.id);
  }

  return {
    branch_only_event_count: branchOnlyEvents.length,
    checked_event_count: checkedEventCount,
    clean_event_count: cleanEventIds.length,
    conflicting_event_count: conflicts.length,
    status: conflicts.length > 0 ? "conflicts" : "clean",
    clean_event_ids: cleanEventIds,
    conflicts,
    next_action: conflicts.length > 0 ? "manual_reconcile_required" : "none",
  };
}

/** A conflict when the event would break a rule once applied on top of what has been applied so far. */
function reconcileRules(loaded: LoadedEvent, replayState: ProductModelState, cwd: string): RuleConflict | null {
  const broken = planningRuleBroken(loaded.event, replayState);
  return broken
    ? {
      event_id: loaded.event.id,
      event_type: loaded.event.type,
      file_path: path.relative(cwd, loaded.path).replaceAll("\\", "/"),
      entity_type: broken.entityType,
      entity_id: broken.entityId,
      rule: broken.rule,
      resolution: "manual_reconcile_required",
    }
    : null;
}

function reconcilePreconditions(
  loaded: LoadedEvent,
  replayState: ProductModelState | null,
  baseState: ProductModelState | null,
  cwd: string,
): ReconciliationConflict[] {
  const preconditions = loaded.event.metadata?.concurrency?.preconditions ?? [];

  return preconditions
    .map((precondition) => buildConflict(loaded, precondition, replayState, baseState, cwd))
    .filter((conflict): conflict is ReconciliationConflict => conflict !== null);
}

function buildConflict(
  loaded: LoadedEvent,
  precondition: ConcurrencyPrecondition,
  replayState: ProductModelState | null,
  baseState: ProductModelState | null,
  cwd: string,
): ReconciliationConflict | null {
  const currentRevision = replayState
    ? getEntityRevision(replayState, precondition.entity_type, precondition.entity_id)
    : undefined;
  const acceptedRevision = baseState
    ? getEntityRevision(baseState, precondition.entity_type, precondition.entity_id)
    : undefined;

  const actualRevision = currentRevision?.revision ?? 0;
  const actualLastAcceptedEntityEventId = acceptedRevision?.lastEventId;
  const revisionMatches = actualRevision === precondition.expected_revision;
  const lastAcceptedEventMatches = precondition.expected_last_entity_event_id === undefined
    || precondition.expected_last_entity_event_id === actualLastAcceptedEntityEventId;

  if (revisionMatches && lastAcceptedEventMatches) {
    return null;
  }

  return {
    event_id: loaded.event.id,
    event_type: loaded.event.type,
    file_path: path.relative(cwd, loaded.path).replaceAll("\\", "/"),
    entity_type: precondition.entity_type,
    entity_id: precondition.entity_id,
    expected_revision: precondition.expected_revision,
    actual_revision: actualRevision,
    ...(precondition.expected_last_entity_event_id
      ? { expected_last_entity_event_id: precondition.expected_last_entity_event_id }
      : {}),
    ...(actualLastAcceptedEntityEventId
      ? { actual_last_entity_event_id: actualLastAcceptedEntityEventId }
      : {}),
    base_event_ids: acceptedRevision ? acceptedRevision.eventIds.slice(Math.min(precondition.expected_revision, acceptedRevision.eventIds.length)) : [],
    resolution: "manual_reconcile_required",
  };
}
