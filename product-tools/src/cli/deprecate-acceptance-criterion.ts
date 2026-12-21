#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { deprecateAcceptanceCriterion } from "../commands/deprecateEntity.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return deprecateAcceptanceCriterion({
    acceptanceCriterionId: requiredArg(args, "acceptance-criterion"),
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

  console.log("Created proposed acceptance criterion deprecation event.");
  console.log(`- acceptance criterion: ${result.id}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "deprecate-acceptance-criterion",
  summary: "Deprecate an acceptance criterion that no longer applies. It and its history are kept, but it no longer counts towards coverage or test status.",
  options: [
    { name: "acceptance-criterion", value: "ID", description: "The acceptance criterion to deprecate, such as AC-001.", required: true },
    { name: "reason", value: "TEXT", description: "Why it no longer applies.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
