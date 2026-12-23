#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { briefArg, briefOptions } from "./briefArg.js";
import { commandFolders } from "./folders.js";
import { changeWorkPackage } from "../commands/workPackages.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return changeWorkPackage({
    workPackageId: requiredArg(args, "work-package"),
    name: singleArg(args, "name"),
    brief: await briefArg(args),
    size: singleArg(args, "size"),
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });
}

async function main(args: ParsedArgs): Promise<void> {
  const result = await execute(args);

  console.log("Changed work package.");
  console.log(`- work package: ${result.workPackageId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "change-work-package",
  summary: "Change a work package's name, brief or size.",
  details: "Give at least one of --name, --brief (or --brief-file) and --size. Only values that differ from the current ones are recorded.",
  options: [
    { name: "work-package", value: "ID", description: "The work package to change, such as WP-001.", required: true },
    { name: "name", value: "TEXT", description: "The new name." },
    ...briefOptions("The new brief."),
    { name: "size", value: "small|medium|large", description: "The new size." },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
