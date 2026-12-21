#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { deprecateFeature } from "../commands/deprecateFeature.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return deprecateFeature({
    featureId: requiredArg(args, "feature"),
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

  console.log("Created proposed feature deprecation event.");
  console.log(`- feature: ${result.featureId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "deprecate-feature",
  summary: "Deprecate a feature, keeping it in the history.",
  options: [
    { name: "feature", value: "ID", description: "The feature to deprecate, such as FEAT-001.", required: true },
    { name: "reason", value: "TEXT", description: "Why it is deprecated.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
