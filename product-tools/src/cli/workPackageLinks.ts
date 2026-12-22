// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, type CommandSpec, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { addWorkPackageLink, removeWorkPackageLink, type WorkPackageLinkKind } from "../commands/workPackages.js";

const WORDING: Record<WorkPackageLinkKind, { option: string; add: string; remove: string; optionDescription: string; added: string; removed: string }> = {
  dependency: {
    option: "depends-on",
    add: "Make a work package depend on another, which must be finished first.",
    remove: "Remove a work package's dependency on another.",
    optionDescription: "The work package it depends on.",
    added: "Added work package dependency.",
    removed: "Removed work package dependency.",
  },
  context: {
    option: "context",
    add: "Make a work package refer to another for context, such as a design they share, without depending on it.",
    remove: "Remove a work package's reference to another for context.",
    optionDescription: "The work package it refers to for context.",
    added: "Added work package context reference.",
    removed: "Removed work package context reference.",
  },
};

/** The add- or remove- command for a dependency or a context reference. */
export function workPackageLinkCommand(kind: WorkPackageLinkKind, action: "add" | "remove"): CommandSpec {
  const wording = WORDING[kind];

  async function execute(args: ParsedArgs) {
    const options = {
      workPackageId: requiredArg(args, "work-package"),
      linkedWorkPackageId: requiredArg(args, wording.option),
      actorId: singleArg(args, "actor-id"),
      actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
      changeProposalId: singleArg(args, "change-proposal-id"),
      conversationId: singleArg(args, "conversation-id"),
      occurredAt: singleArg(args, "occurred-at"),
      ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
    };
    return action === "add" ? addWorkPackageLink(kind, options) : removeWorkPackageLink(kind, options);
  }

  async function main(args: ParsedArgs): Promise<void> {
    const result = await execute(args);
    console.log(action === "add" ? wording.added : wording.removed);
    console.log(`- work package: ${result.workPackageId}`);
    console.log(`- ${kind === "dependency" ? "depends on" : "context"}: ${result.linkedWorkPackageId}`);
    console.log(`- event: ${result.eventId}`);
    console.log(`- wrote: ${result.file}`);
  }

  return defineCommand({
    name: `${action}-work-package-${kind}`,
    summary: action === "add" ? wording.add : wording.remove,
    options: [
      { name: "work-package", value: "ID", description: "The work package to change, such as WP-002.", required: true },
      { name: wording.option, value: "ID", description: wording.optionDescription, required: true },
      ...EVENT_WRITER_OPTIONS,
    ],
    execute,
    run: main,
  });
}
