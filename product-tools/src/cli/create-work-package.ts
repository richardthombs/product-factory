#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg, UsageError } from "./args.js";
import { briefArg, briefOptions } from "./briefArg.js";
import { commandFolders } from "./folders.js";
import { createWorkPackage } from "../commands/workPackages.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  const brief = await briefArg(args);
  if (brief === undefined) {
    throw new UsageError("Missing required argument --brief, or --brief-file");
  }
  return createWorkPackage({
    name: requiredArg(args, "name"),
    brief,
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

  console.log("Created work package.");
  console.log(`- work package: ${result.workPackageId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "create-work-package",
  summary: "Add a work package: a brief for one piece of delivery work.",
  details: "Give the brief with --brief, or with --brief-file when it has more than one line. Link it to other work packages with add-work-package-dependency and add-work-package-context.",
  options: [
    { name: "name", value: "TEXT", description: "The work package's name.", required: true },
    ...briefOptions("What the work is, for the person or agent who will do it. Required unless --brief-file is given."),
    { name: "size", value: "small|medium|large", description: "How big the work is." },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
