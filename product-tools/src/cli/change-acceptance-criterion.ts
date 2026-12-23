#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { changeAcceptanceCriterion } from "../commands/changeAcceptanceCriterion.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return changeAcceptanceCriterion({
    acceptanceCriterionId: requiredArg(args, "acceptance-criterion"),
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

  console.log("Created proposed acceptance criterion change event.");
  console.log(`- acceptance criterion: ${result.acceptanceCriterionId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
  if (result.invalidatedTestIds.length > 0) {
    console.log(`- needs re-run: ${result.invalidatedTestIds.join(", ")}, whose earlier results no longer count`);
  }
}

export const command = defineCommand({
  name: "change-acceptance-criterion",
  summary: "Change an acceptance criterion's text.",
  options: [
    { name: "acceptance-criterion", value: "ID", description: "The acceptance criterion to change, such as AC-001.", required: true },
    { name: "text", value: "TEXT", description: "The new text.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
