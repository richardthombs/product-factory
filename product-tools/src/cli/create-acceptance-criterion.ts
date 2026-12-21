#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { createAcceptanceCriterion } from "../commands/createAcceptanceCriterion.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return createAcceptanceCriterion({
    requirementId: requiredArg(args, "requirement"),
    text: requiredArg(args, "text"),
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

  console.log("Created acceptance criterion.");
  console.log(`- acceptance criterion: ${result.acceptanceCriterionId}`);
  console.log(`- requirement: ${result.requirementId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "create-acceptance-criterion",
  summary: "Add an acceptance criterion to an existing requirement.",
  options: [
    { name: "requirement", value: "ID", description: "The requirement the criterion belongs to, such as REQ-001.", required: true },
    { name: "text", value: "TEXT", description: "The criterion, usually in Given, when, then form.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
