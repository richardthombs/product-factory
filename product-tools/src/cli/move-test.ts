#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { moveTest } from "../commands/moveTest.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return moveTest({
    testId: requiredArg(args, "test"),
    acceptanceCriterionId: requiredArg(args, "acceptance-criterion"),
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

  console.log("Created proposed test move event.");
  console.log(`- test: ${result.testId}`);
  console.log(`- from acceptance criterion: ${result.fromAcceptanceCriterionId}`);
  console.log(`- to acceptance criterion: ${result.acceptanceCriterionId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "move-test",
  summary: "Move a test scenario to another acceptance criterion, keeping its id.",
  options: [
    { name: "test", value: "ID", description: "The test scenario to move, such as TEST-001.", required: true },
    { name: "acceptance-criterion", value: "ID", description: "The acceptance criterion to move it to, such as AC-002.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
