#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { moveAcceptanceCriterion } from "../commands/moveAcceptanceCriterion.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return moveAcceptanceCriterion({
    acceptanceCriterionId: requiredArg(args, "acceptance-criterion"),
    requirementId: requiredArg(args, "requirement"),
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

  console.log("Created proposed acceptance criterion move event.");
  console.log(`- acceptance criterion: ${result.acceptanceCriterionId}`);
  console.log(`- from requirement: ${result.fromRequirementId}`);
  console.log(`- to requirement: ${result.requirementId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "move-acceptance-criterion",
  summary: "Move an acceptance criterion, with its test scenarios, to another requirement.",
  options: [
    { name: "acceptance-criterion", value: "ID", description: "The acceptance criterion to move, such as AC-001.", required: true },
    { name: "requirement", value: "ID", description: "The requirement to move it to, such as REQ-002.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
