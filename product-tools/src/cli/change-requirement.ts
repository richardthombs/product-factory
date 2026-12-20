#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { changeRequirement } from "../commands/changeRequirement.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await changeRequirement({
    requirementId: requiredArg(args, "requirement"),
    description: requiredArg(args, "description"),
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });

  console.log("Created proposed requirement change event.");
  console.log(`- requirement: ${result.requirementId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "change-requirement",
  summary: "Change a requirement's text.",
  options: [
    { name: "requirement", value: "ID", description: "The requirement to change, such as REQ-001.", required: true },
    { name: "description", value: "TEXT", description: "The new text.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  run: main,
});

runIfMain(import.meta.url, command);
