// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { currentCriterionSnapshot, sameBehaviour, snapshotFromPayload, startingFromDelivered, type CriterionStartingPointPayload } from "../domain/deliverables.js";
import { loadMergeBaseEvents } from "../delta/gitEvents.js";
import type { DeliverableState, ProductModelState } from "../projection/types.js";
import { replayEvents } from "../projection/replay.js";
import { nextEntityId } from "../util/ids.js";
import { DEFAULT_EVENTS_ROOT } from "../validation/validateEvents.js";
import type { LoadedEvent } from "../validation/types.js";
import { DELIVERABLE_KINDS, type DeliverableKind } from "../schemas/events.js";
import { currentState, nonEmpty, requireWorkPackage, writeEvent, type WorkPackageWriterOptions } from "./workPackages.js";
import { deliveredMessage, deprecatedMessage, unfinishedDeliverableContaining } from "../domain/workPackages.js";

/** How each kind of deliverable is named to people, and on the command line. */
const KIND_LABELS: Record<DeliverableKind, { label: string; option: string }> = {
  criteria: { label: "criteria deliverable", option: "criteria" },
  task: { label: "task", option: "task" },
  owner_action: { label: "owner action", option: "owner-action" },
};

/** A kind as given on the command line: criteria, task or owner-action. */
export function parseDeliverableKind(kind: string): DeliverableKind {
  const normalised = kind.trim().replaceAll("-", "_");
  if (!(DELIVERABLE_KINDS as readonly string[]).includes(normalised)) {
    throw new Error(`Kind '${kind}' is not allowed. Use one of: ${DELIVERABLE_KINDS.map((value) => KIND_LABELS[value].option).join(", ")}.`);
  }
  return normalised as DeliverableKind;
}

export function requireDeliverable(state: ProductModelState, id: string): DeliverableState {
  const deliverable = state.deliverables.get(id);
  if (!deliverable) {
    throw new Error(`Deliverable '${id}' does not exist`);
  }
  return deliverable;
}

/**
 * The unfinished deliverable an acceptance criterion is in, if any. When it is
 * only in deliverables of delivered work packages, says so instead, since
 * those cannot be changed.
 */
function deliverableContaining(state: ProductModelState, acceptanceCriterionId: string): DeliverableState | undefined {
  return unfinishedDeliverableContaining(state, acceptanceCriterionId);
}

/** The unfinished deliverable holding a criterion, refusing when there is none. */
function requireHolder(state: ProductModelState, acceptanceCriterionId: string): DeliverableState {
  const holder = deliverableContaining(state, acceptanceCriterionId);
  if (holder) {
    return holder;
  }
  const finished = [...state.deliverables.values()].find((deliverable) => deliverable.criteria.some((criterion) => criterion.acceptanceCriterionId === acceptanceCriterionId));
  if (finished) {
    const why = finished.deprecatedReason !== undefined ? deprecatedMessage(finished) : deliveredMessage(finished.workPackageId);
    throw new Error(`Acceptance criterion ${acceptanceCriterionId} is only in ${finished.id}, and ${why} Add it to a new deliverable with add-deliverable-criterion.`);
  }
  throw new Error(`Acceptance criterion ${acceptanceCriterionId} is not in a deliverable; add it with add-deliverable-criterion.`);
}

/** "a task" or "an owner action". */
function withArticle(kind: DeliverableKind): string {
  const label = KIND_LABELS[kind].label;
  return /^[aeiou]/.test(label) ? `an ${label}` : `a ${label}`;
}

export type CreateDeliverableOptions = WorkPackageWriterOptions & {
  workPackageId: string;
  kind: string;
  name: string;
  description: string;
  doneWhen?: string;
};

export type DeliverableResult = { deliverableId: string; workPackageId: string; eventId: string; file: string };

/** Adds a deliverable to a work package: a criteria deliverable, a task or an owner action. */
export async function createDeliverable(options: CreateDeliverableOptions): Promise<DeliverableResult> {
  const kind = parseDeliverableKind(options.kind);
  const name = nonEmpty(options.name, "name")!;
  const description = nonEmpty(options.description, "description")!;
  const doneWhen = nonEmpty(options.doneWhen, "statement of what done means");
  if (kind === "criteria" && doneWhen !== undefined) {
    throw new Error("A criteria deliverable is done when its criteria are, so it takes no --done-when.");
  }
  if (kind !== "criteria" && doneWhen === undefined) {
    throw new Error(`${capitalise(withArticle(kind))} must say what done means: give --done-when.`);
  }
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "create deliverable");
  const workPackage = requireWorkPackage(state, options.workPackageId);

  const deliverableId = nextEntityId(
    "DEL",
    validation.events.flatMap(({ event }) => (event.type === "DeliverableAdded" ? [event.payload.deliverable_id] : [])),
  );
  const written = await writeEvent(options, validation.events, state, [], {
    type: "DeliverableAdded",
    payload: { deliverable_id: deliverableId, work_package_id: workPackage.id, kind, name, description, ...(doneWhen !== undefined ? { done_when: doneWhen } : {}) },
  });
  return { deliverableId, workPackageId: workPackage.id, ...written };
}

export type ChangeDeliverableOptions = WorkPackageWriterOptions & {
  deliverableId: string;
  name?: string;
  description?: string;
  doneWhen?: string;
};

/** Changes a deliverable's name, description or statement of what done means, recording only the values that differ. */
export async function changeDeliverable(options: ChangeDeliverableOptions): Promise<DeliverableResult> {
  const name = nonEmpty(options.name, "name");
  const description = nonEmpty(options.description, "description");
  const doneWhen = nonEmpty(options.doneWhen, "statement of what done means");
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "change deliverable");
  const deliverable = requireDeliverable(state, options.deliverableId);
  if (deliverable.kind === "criteria" && doneWhen !== undefined) {
    throw new Error(`${deliverable.id} is a criteria deliverable, which is done when its criteria are, so it takes no --done-when.`);
  }
  if (name === undefined && description === undefined && doneWhen === undefined) {
    throw new Error(`Nothing would change: give ${deliverable.id} a new name with --name, a new description with --description${deliverable.kind === "criteria" ? "" : ", a new --done-when"}, or more than one of them.`);
  }
  const changed = {
    ...(name !== undefined && name !== deliverable.name ? { name } : {}),
    ...(description !== undefined && description !== deliverable.description ? { description } : {}),
    ...(doneWhen !== undefined && doneWhen !== deliverable.doneWhen ? { done_when: doneWhen } : {}),
  };
  if (Object.keys(changed).length === 0) {
    throw new Error(`Nothing would change: ${deliverable.id} already has the values given.`);
  }
  const written = await writeEvent(options, validation.events, state, [["deliverable", deliverable.id]], {
    type: "DeliverableChanged",
    payload: { deliverable_id: deliverable.id, ...changed },
  });
  return { deliverableId: deliverable.id, workPackageId: deliverable.workPackageId, ...written };
}

export type MoveDeliverableOptions = WorkPackageWriterOptions & {
  deliverableId: string;
  workPackageId: string;
};

/** Moves a deliverable, with everything in it, to another work package. */
export async function moveDeliverable(options: MoveDeliverableOptions): Promise<DeliverableResult> {
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "move deliverable");
  const deliverable = requireDeliverable(state, options.deliverableId);
  const target = requireWorkPackage(state, options.workPackageId);
  if (deliverable.workPackageId === target.id) {
    throw new Error(`Nothing would change: ${deliverable.id} is already in ${target.id}`);
  }
  const written = await writeEvent(options, validation.events, state, [["deliverable", deliverable.id]], {
    type: "DeliverableMovedToWorkPackage",
    payload: { deliverable_id: deliverable.id, work_package_id: target.id },
  });
  return { deliverableId: deliverable.id, workPackageId: target.id, ...written };
}

export type DeliverableCriterionOptions = WorkPackageWriterOptions & {
  deliverableId: string;
  acceptanceCriterionId: string;
};

export type AddDeliverableCriterionOptions = DeliverableCriterionOptions & {
  /** A branch whose merge-base with the current branch gives where the work starts from. */
  baseBranch?: string;
};

export type DeliverableCriterionResult = { deliverableId: string; acceptanceCriterionId: string; eventId: string; file: string };

/** Refuses a deliverable that cannot hold acceptance criteria. */
function requireCriteriaDeliverable(deliverable: DeliverableState, action: string): void {
  if (deliverable.kind !== "criteria") {
    throw new Error(`${deliverable.id} is ${withArticle(deliverable.kind)}, not a criteria deliverable, so ${action}.`);
  }
}

/**
 * Adds an acceptance criterion to a criteria deliverable, recording its current
 * revision and text as the target. With a base branch, where the work starts
 * from is the criterion at the merge-base, or nothing if it was not there;
 * without one, it is the target of the most recently delivered deliverable
 * that held it, or unknown when none did.
 */
export async function addDeliverableCriterion(options: AddDeliverableCriterionOptions): Promise<DeliverableCriterionResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const { validation, state } = await currentState(eventsRoot, "add deliverable criterion");
  const deliverable = requireDeliverable(state, options.deliverableId);
  requireCriteriaDeliverable(deliverable, "acceptance criteria cannot be added to it");
  const criterion = state.acceptanceCriteria.get(options.acceptanceCriterionId);
  if (!criterion) {
    throw new Error(`Acceptance criterion '${options.acceptanceCriterionId}' does not exist`);
  }
  const existing = deliverableContaining(state, criterion.id);
  if (existing?.id === deliverable.id) {
    throw new Error(`Nothing would change: ${criterion.id} is already in ${deliverable.id}`);
  }
  if (existing) {
    throw new Error(`Acceptance criterion ${criterion.id} is already in deliverable ${existing.id}, in ${existing.workPackageId}. Move it with move-deliverable-criterion, or remove it from there first.`);
  }

  // Without a base branch, the work starts from what was last delivered for the criterion, if anything was.
  const starting = options.baseBranch === undefined
    ? startingFromDelivered(state, validation.events, criterion.id)
    : await startingPointAtMergeBase(options.baseBranch, eventsRoot, validation.events, criterion.id);
  const written = await writeEvent(options, validation.events, state, [["deliverable", deliverable.id]], {
    type: "DeliverableCriterionAdded",
    payload: { deliverable_id: deliverable.id, acceptance_criterion_id: criterion.id, starting, target: currentCriterionSnapshot(state, criterion.id)! },
  });
  return { deliverableId: deliverable.id, acceptanceCriterionId: criterion.id, ...written };
}

/** The criterion as it was when the current branch left the base branch, or no criterion if it did not exist then. */
async function startingPointAtMergeBase(baseBranch: string, eventsRoot: string, events: LoadedEvent[], acceptanceCriterionId: string): Promise<CriterionStartingPointPayload> {
  const { commit, events: atMergeBase } = await loadMergeBaseEvents(baseBranch, eventsRoot, path.dirname(path.resolve(eventsRoot)), events);
  const hasProduct = atMergeBase.some(({ event }) => event.type === "ProductCreated");
  const snapshot = hasProduct ? currentCriterionSnapshot(replayEvents(atMergeBase), acceptanceCriterionId) : undefined;
  return { source: "merge_base", base_branch: baseBranch, commit, ...(snapshot ? { criterion: snapshot } : {}) };
}

/** Brings a criterion in a deliverable up to date: its target becomes the criterion as it is now, for the reason given. */
export async function updateDeliverableCriterion(options: WorkPackageWriterOptions & { acceptanceCriterionId: string; reason: string }): Promise<DeliverableCriterionResult> {
  const reason = nonEmpty(options.reason, "reason")!;
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "update deliverable criterion");
  const deliverable = requireHolder(state, options.acceptanceCriterionId);
  const recorded = deliverable.criteria.find((criterion) => criterion.acceptanceCriterionId === options.acceptanceCriterionId)!;
  const current = currentCriterionSnapshot(state, options.acceptanceCriterionId)!;
  if (sameBehaviour(snapshotFromPayload(current), recorded.target)) {
    throw new Error(`Nothing would change: the text and deprecation of ${options.acceptanceCriterionId} still match its target in ${deliverable.id}.`);
  }
  const written = await writeEvent(options, validation.events, state, [["deliverable", deliverable.id]], {
    type: "DeliverableCriterionUpdated",
    payload: { deliverable_id: deliverable.id, acceptance_criterion_id: options.acceptanceCriterionId, target: current, reason },
  });
  return { deliverableId: deliverable.id, acceptanceCriterionId: options.acceptanceCriterionId, ...written };
}

/** Removes an acceptance criterion from a deliverable, so it can be planned elsewhere. */
export async function removeDeliverableCriterion(options: DeliverableCriterionOptions): Promise<DeliverableCriterionResult> {
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "remove deliverable criterion");
  const deliverable = requireDeliverable(state, options.deliverableId);
  if (!deliverable.criteria.some((criterion) => criterion.acceptanceCriterionId === options.acceptanceCriterionId)) {
    throw new Error(`Nothing would change: ${deliverable.id} does not contain ${options.acceptanceCriterionId}`);
  }
  const written = await writeEvent(options, validation.events, state, [["deliverable", deliverable.id]], {
    type: "DeliverableCriterionRemoved",
    payload: { deliverable_id: deliverable.id, acceptance_criterion_id: options.acceptanceCriterionId },
  });
  return { deliverableId: deliverable.id, acceptanceCriterionId: options.acceptanceCriterionId, ...written };
}

export type MoveDeliverableCriterionResult = DeliverableCriterionResult & { fromDeliverableId: string };

/** Moves an acceptance criterion to another criteria deliverable, keeping what was recorded when it was added. */
export async function moveDeliverableCriterion(options: DeliverableCriterionOptions): Promise<MoveDeliverableCriterionResult> {
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "move deliverable criterion");
  const target = requireDeliverable(state, options.deliverableId);
  requireCriteriaDeliverable(target, "acceptance criteria cannot be moved to it");
  const from = requireHolder(state, options.acceptanceCriterionId);
  if (from.id === target.id) {
    throw new Error(`Nothing would change: ${options.acceptanceCriterionId} is already in ${target.id}`);
  }
  const written = await writeEvent(options, validation.events, state, [["deliverable", from.id], ["deliverable", target.id]], {
    type: "DeliverableCriterionMoved",
    payload: { acceptance_criterion_id: options.acceptanceCriterionId, from_deliverable_id: from.id, to_deliverable_id: target.id },
  });
  return { deliverableId: target.id, fromDeliverableId: from.id, acceptanceCriterionId: options.acceptanceCriterionId, ...written };
}

/**
 * Deprecates a deliverable that is no longer wanted. It stays in its work
 * package and its history, but nothing can change it, it no longer counts
 * towards its work package's status, and its criteria can be planned elsewhere.
 */
export async function deprecateDeliverable(options: WorkPackageWriterOptions & { deliverableId: string; reason: string }): Promise<DeliverableResult> {
  const reason = nonEmpty(options.reason, "reason")!;
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "deprecate deliverable");
  const deliverable = requireDeliverable(state, options.deliverableId);
  const written = await writeEvent(options, validation.events, state, [["deliverable", deliverable.id]], {
    type: "DeliverableDeprecated",
    payload: { deliverable_id: deliverable.id, reason },
  });
  return { deliverableId: deliverable.id, workPackageId: deliverable.workPackageId, ...written };
}

function capitalise(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}
