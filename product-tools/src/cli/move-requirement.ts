#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { moveRequirement } from "../commands/moveRequirement.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return moveRequirement({
    requirementId: requiredArg(args, "requirement"),
    featureId: requiredArg(args, "feature"),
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

  console.log("Created proposed requirement move event.");
  console.log(`- requirement: ${result.requirementId}`);
  console.log(`- from feature: ${result.fromFeatureId}`);
  console.log(`- to feature: ${result.featureId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "move-requirement",
  summary: "Move a requirement, with its acceptance criteria and tests, to another feature.",
  options: [
    { name: "requirement", value: "ID", description: "The requirement to move, such as REQ-001.", required: true },
    { name: "feature", value: "ID", description: "The feature to move it to, such as FEAT-002.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
