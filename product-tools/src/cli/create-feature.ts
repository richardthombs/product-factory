#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { createFeature } from "../commands/createFeature.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await createFeature({
    capabilityId: requiredArg(args, "capability"),
    name: requiredArg(args, "name"),
    description: requiredArg(args, "description"),
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });

  console.log("Created proposed feature change.");
  console.log(`- feature: ${result.featureId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "create-feature",
  summary: "Add a feature to a capability. Add its requirements with create-requirement.",
  options: [
    { name: "capability", value: "ID", description: "The capability the feature belongs to, such as CAP-001.", required: true },
    { name: "name", value: "TEXT", description: "The feature's name.", required: true },
    { name: "description", value: "TEXT", description: "What the feature does.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  run: main,
});

runIfMain(import.meta.url, command);
