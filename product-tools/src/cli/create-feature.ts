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
    requirementDescription: requiredArg(args, "requirement-description"),
    acceptanceCriterionTexts: args["acceptance-criterion-text"] ?? [],
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });

  console.log("Created proposed feature change.");
  console.log(`- feature: ${result.featureId}`);
  console.log(`- requirement: ${result.requirementId}`);
  console.log(`- acceptance criteria: ${result.acceptanceCriterionIds.join(", ")}`);
  console.log(`- events: ${result.eventIds.join(", ")}`);
  for (const file of result.files) {
    console.log(`- wrote: ${file}`);
  }
}

export const command = defineCommand({
  name: "create-feature",
  summary: "Add a feature with a first requirement and its acceptance criteria.",
  options: [
    { name: "capability", value: "ID", description: "The capability the feature belongs to, such as CAP-001.", required: true },
    { name: "name", value: "TEXT", description: "The feature's name.", required: true },
    { name: "description", value: "TEXT", description: "What the feature does.", required: true },
    { name: "requirement-description", value: "TEXT", description: "The first requirement's text.", required: true },
    { name: "acceptance-criterion-text", value: "TEXT", description: "An acceptance criterion of the first requirement. Give at least one.", repeatable: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  run: main,
});

runIfMain(import.meta.url, command);
