#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { changeFeature } from "../commands/changeFeature.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await changeFeature({
    featureId: requiredArg(args, "feature"),
    description: requiredArg(args, "description"),
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });

  console.log("Created proposed feature change event.");
  console.log(`- feature: ${result.featureId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "change-feature",
  summary: "Change a feature's description.",
  options: [
    { name: "feature", value: "ID", description: "The feature to change, such as FEAT-001.", required: true },
    { name: "description", value: "TEXT", description: "The new description.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  run: main,
});

runIfMain(import.meta.url, command);
