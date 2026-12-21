#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { deprecateRequirement } from "../commands/deprecateEntity.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return deprecateRequirement({
    requirementId: requiredArg(args, "requirement"),
    reason: requiredArg(args, "reason"),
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

  console.log("Created proposed requirement deprecation event.");
  console.log(`- requirement: ${result.id}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "deprecate-requirement",
  summary: "Deprecate a requirement that no longer applies. It and its history are kept, but it no longer counts towards coverage or test status.",
  options: [
    { name: "requirement", value: "ID", description: "The requirement to deprecate, such as REQ-001.", required: true },
    { name: "reason", value: "TEXT", description: "Why it no longer applies.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
