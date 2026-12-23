// SPDX-License-Identifier: GPL-3.0-or-later
import { replayEvents } from "../projection/replay.js";
import { DEFAULT_MODEL_ROOT } from "../projection/projectModel.js";
import type { ProductModelState, WorkPackageState } from "../projection/types.js";
import { nextEntityId, nextEventId } from "../util/ids.js";
import { allocateOccurredAt } from "../util/eventTime.js";
import { DEFAULT_EVENTS_ROOT, validateEvents } from "../validation/validateEvents.js";
import type { LoadedEvent } from "../validation/types.js";
import { EVENT_FORMAT_VERSION, type EntityType, type ProductEvent, type WorkPackageSize } from "../schemas/events.js";
import { deliveredMessage, deliveredWorkPackageChanged, deprecatedDeliverableChanged, deprecatedMessage, dependencyLoop, describeLoop, isWorkPackageSize, sizeNotAllowedMessage } from "../domain/workPackages.js";
import { buildConcurrencyMetadata, currentEntityPrecondition } from "./concurrency.js";
import { appendEvent, eventSource } from "./nameAndDescription.js";

/** Options every command that writes a work package event takes. */
export type WorkPackageWriterOptions = {
  actorId?: string;
  actorType?: "agent" | "human" | "system";
  changeProposalId?: string;
  conversationId?: string;
  eventsRoot?: string;
  modelRoot?: string;
  occurredAt?: string;
};

const DEFAULT_ACTOR_ID = "work_package_planner";

export async function currentState(eventsRoot: string, action: string) {
  const validation = await validateEvents(eventsRoot);
  if (validation.errors.length > 0) {
    const details = validation.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Cannot ${action} because the current event stream is invalid:\n${details}`);
  }
  return { validation, state: replayEvents(validation.events) };
}

export function requireWorkPackage(state: ProductModelState, id: string): WorkPackageState {
  const workPackage = state.workPackages.get(id);
  if (!workPackage) {
    throw new Error(`Work package '${id}' does not exist`);
  }
  return workPackage;
}

/** A size given as text, checked against the sizes allowed. */
function checkedSize(size: string | undefined): WorkPackageSize | undefined {
  if (size === undefined) {
    return undefined;
  }
  const trimmed = size.trim();
  if (!isWorkPackageSize(trimmed)) {
    throw new Error(sizeNotAllowedMessage(size));
  }
  return trimmed;
}

/** Text that must not be empty, with surrounding white space removed. */
export function nonEmpty(value: string | undefined, label: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    throw new Error(`A ${label} cannot be empty`);
  }
  return trimmed;
}

/** Builds the event's common fields, writes it, rebuilds the model and returns the file written. */
export async function writeEvent(
  options: WorkPackageWriterOptions,
  events: LoadedEvent[],
  state: ProductModelState,
  /** The entities whose current revisions the event expects, such as the work package it changes. */
  expected: Array<[EntityType, string]>,
  typeAndPayload: Pick<ProductEvent, "type" | "payload">,
): Promise<{ eventId: string; file: string }> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const modelRoot = options.modelRoot ?? DEFAULT_MODEL_ROOT;
  // Nothing may change a delivered work package or its deliverables.
  const locked = deliveredWorkPackageChanged(typeAndPayload, state);
  if (locked) {
    throw new Error(deliveredMessage(locked));
  }
  // Nor a deprecated deliverable.
  const deprecated = deprecatedDeliverableChanged(typeAndPayload, state);
  if (deprecated) {
    throw new Error(deprecatedMessage(deprecated));
  }
  const occurredAt = allocateOccurredAt(events, options.occurredAt);
  const source = eventSource(options.changeProposalId, options.conversationId);
  const metadata = buildConcurrencyMetadata(
    expected.map(([entityType, id]) => currentEntityPrecondition(state, entityType, id)),
  );
  const event = {
    format_version: EVENT_FORMAT_VERSION,
    id: nextEventId(events, occurredAt),
    type: typeAndPayload.type,
    occurred_at: occurredAt,
    actor: { type: options.actorType ?? "agent", id: options.actorId ?? DEFAULT_ACTOR_ID },
    ...(source ? { source } : {}),
    ...(metadata ? { metadata } : {}),
    payload: typeAndPayload.payload,
  } as ProductEvent;
  const file = await appendEvent(eventsRoot, modelRoot, event);
  return { eventId: event.id, file };
}

export type CreateWorkPackageOptions = WorkPackageWriterOptions & {
  name: string;
  /** Markdown. */
  brief: string;
  size?: string;
};

export type CreateWorkPackageResult = { workPackageId: string; eventId: string; file: string };

/** Adds a work package, with no deliverables and no links. */
export async function createWorkPackage(options: CreateWorkPackageOptions): Promise<CreateWorkPackageResult> {
  const name = nonEmpty(options.name, "name")!;
  const brief = nonEmpty(options.brief, "brief")!;
  const size = checkedSize(options.size);
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "create work package");

  const workPackageId = nextEntityId(
    "WP",
    validation.events.flatMap(({ event }) => (event.type === "WorkPackageAdded" ? [event.payload.work_package_id] : [])),
  );
  const written = await writeEvent(options, validation.events, state, [], {
    type: "WorkPackageAdded",
    payload: { work_package_id: workPackageId, name, brief, ...(size !== undefined ? { size } : {}) },
  });
  return { workPackageId, ...written };
}

export type ChangeWorkPackageOptions = WorkPackageWriterOptions & {
  workPackageId: string;
  name?: string;
  brief?: string;
  size?: string;
};

export type ChangeWorkPackageResult = { workPackageId: string; eventId: string; file: string };

/** Changes a work package's name, brief or size, recording only the values that differ from the current ones. */
export async function changeWorkPackage(options: ChangeWorkPackageOptions): Promise<ChangeWorkPackageResult> {
  const name = nonEmpty(options.name, "name");
  const brief = nonEmpty(options.brief, "brief");
  const size = checkedSize(options.size);
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, "change work package");
  const workPackage = requireWorkPackage(state, options.workPackageId);

  if (name === undefined && brief === undefined && size === undefined) {
    throw new Error(`Nothing would change: give ${workPackage.id} a new name with --name, a new brief with --brief, a new size with --size, or more than one of them.`);
  }
  const changed = {
    ...(name !== undefined && name !== workPackage.name ? { name } : {}),
    ...(brief !== undefined && brief !== workPackage.brief ? { brief } : {}),
    ...(size !== undefined && size !== workPackage.size ? { size } : {}),
  };
  if (Object.keys(changed).length === 0) {
    const given = [name !== undefined ? "name" : null, brief !== undefined ? "brief" : null, size !== undefined ? "size" : null].filter((field) => field !== null);
    throw new Error(`Nothing would change: ${workPackage.id} already has the ${listInWords(given as string[])} given.`);
  }

  const written = await writeEvent(options, validation.events, state, [["work_package", workPackage.id]], {
    type: "WorkPackageChanged",
    payload: { work_package_id: workPackage.id, ...changed },
  });
  return { workPackageId: workPackage.id, ...written };
}

/** A link from one work package to another: a dependency, or a reference for context. */
export type WorkPackageLinkKind = "dependency" | "context";

export type WorkPackageLinkOptions = WorkPackageWriterOptions & {
  workPackageId: string;
  /** The work package depended on, or referred to for context. */
  linkedWorkPackageId: string;
};

export type WorkPackageLinkResult = { workPackageId: string; linkedWorkPackageId: string; eventId: string; file: string };

const LINK_WORDS: Record<WorkPackageLinkKind, { verb: string; present: string; noun: string }> = {
  dependency: { verb: "depend on", present: "depends on", noun: "dependency" },
  context: { verb: "refer to", present: "refers to", noun: "context reference" },
};

/** Adds a dependency or a context reference from one work package to another. */
export async function addWorkPackageLink(kind: WorkPackageLinkKind, options: WorkPackageLinkOptions): Promise<WorkPackageLinkResult> {
  return changeWorkPackageLink(kind, "add", options);
}

/** Removes a dependency or a context reference from one work package to another. */
export async function removeWorkPackageLink(kind: WorkPackageLinkKind, options: WorkPackageLinkOptions): Promise<WorkPackageLinkResult> {
  return changeWorkPackageLink(kind, "remove", options);
}

async function changeWorkPackageLink(kind: WorkPackageLinkKind, action: "add" | "remove", options: WorkPackageLinkOptions): Promise<WorkPackageLinkResult> {
  const words = LINK_WORDS[kind];
  const forContext = kind === "context" ? " for context" : "";
  const { validation, state } = await currentState(options.eventsRoot ?? DEFAULT_EVENTS_ROOT, `${action} work package ${words.noun}`);
  const workPackage = requireWorkPackage(state, options.workPackageId);
  const linked = requireWorkPackage(state, options.linkedWorkPackageId);
  const links = kind === "dependency" ? workPackage.dependsOn : workPackage.context;

  if (action === "add") {
    if (workPackage.id === linked.id) {
      throw new Error(`${workPackage.id} cannot ${words.verb} itself${forContext}`);
    }
    if (links.includes(linked.id)) {
      throw new Error(`Nothing would change: ${workPackage.id} already ${words.present} ${linked.id}${forContext}`);
    }
    if (kind === "dependency") {
      const loop = dependencyLoop((id) => state.workPackages.get(id)?.dependsOn ?? [], workPackage.id, linked.id);
      if (loop) {
        throw new Error(`Cannot make ${workPackage.id} depend on ${linked.id}, because that would make a loop of dependencies: ${describeLoop(loop)}`);
      }
    }
  } else if (!links.includes(linked.id)) {
    throw new Error(`Nothing would change: ${workPackage.id} does not ${words.verb} ${linked.id}${forContext}`);
  }

  const type = kind === "dependency"
    ? (action === "add" ? "WorkPackageDependencyAdded" : "WorkPackageDependencyRemoved")
    : (action === "add" ? "WorkPackageContextAdded" : "WorkPackageContextRemoved");
  const payload = kind === "dependency"
    ? { work_package_id: workPackage.id, depends_on_work_package_id: linked.id }
    : { work_package_id: workPackage.id, context_work_package_id: linked.id };
  const written = await writeEvent(options, validation.events, state, [["work_package", workPackage.id]], { type, payload } as Pick<ProductEvent, "type" | "payload">);
  return { workPackageId: workPackage.id, linkedWorkPackageId: linked.id, ...written };
}

/** "name", "name and brief", "name, brief and size". */
function listInWords(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
