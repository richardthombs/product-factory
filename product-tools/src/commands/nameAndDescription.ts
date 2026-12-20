// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { projectModel } from "../projection/projectModel.js";
import { notifyEventsAppended } from "../notifications/publish.js";
import type { ProductEvent } from "../schemas/events.js";
import { slugify } from "../util/slug.js";

/** A new name, a new description, or both; a value left out is not changed. */
export type NewNameAndDescription = {
  name?: string;
  description?: string;
};

/**
 * The values among those given that differ from the entity's current ones.
 * Stops, explaining that nothing would change, when none is given or every
 * one given is already the current value.
 */
export function changedNameAndDescription(
  current: { name: string; description: string },
  given: NewNameAndDescription,
  entityLabel: string,
): NewNameAndDescription {
  const name = given.name?.trim();
  const description = given.description?.trim();
  if (name === "") {
    throw new Error(`A name cannot be empty`);
  }
  if (description === "") {
    throw new Error(`A description cannot be empty`);
  }
  if (name === undefined && description === undefined) {
    throw new Error(`Nothing would change: give ${entityLabel} a new name with --name, a new description with --description, or both.`);
  }
  const changed: NewNameAndDescription = {
    ...(name !== undefined && name !== current.name ? { name } : {}),
    ...(description !== undefined && description !== current.description ? { description } : {}),
  };
  if (changed.name === undefined && changed.description === undefined) {
    throw new Error(`Nothing would change: ${entityLabel} already has the ${name !== undefined && description !== undefined ? "name and description" : name !== undefined ? "name" : "description"} given.`);
  }
  return changed;
}

export function eventSource(changeProposalId?: string, conversationId?: string) {
  const source = {
    ...(changeProposalId ? { change_proposal_id: changeProposalId } : {}),
    ...(conversationId ? { conversation_id: conversationId } : {}),
  };
  return Object.keys(source).length > 0 ? source : undefined;
}

/**
 * Writes one event file, rebuilds the model and tells open review pages. If
 * anything fails, the file is removed and the model rebuilt without it.
 */
export async function appendEvent(eventsRoot: string, modelRoot: string, event: ProductEvent): Promise<string> {
  const [year, month, day] = event.occurred_at.slice(0, 10).split("-");
  const typeSlug = slugify(event.type.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));
  const file = path.join(eventsRoot, year, month, day, `${event.id}-${typeSlug}.yaml`);
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, YAML.stringify(event), { encoding: "utf8", flag: "wx" });
    await projectModel(eventsRoot, modelRoot);
    await notifyEventsAppended(eventsRoot, [event.id]);
    return file;
  } catch (error) {
    await rm(file, { force: true });
    await projectModel(eventsRoot, modelRoot).catch(() => undefined);
    throw error;
  }
}
