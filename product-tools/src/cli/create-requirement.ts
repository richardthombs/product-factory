#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { createRequirement } from "../commands/createRequirement.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await createRequirement({
    featureId: requiredArg(args, "feature"),
    description: requiredArg(args, "description"),
    acceptanceCriterionTexts: args["acceptance-criterion-text"] ?? [],
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });

  console.log("Created proposed requirement change.");
  console.log(`- requirement: ${result.requirementId}`);
  console.log(`- acceptance criteria: ${result.acceptanceCriterionIds.join(", ")}`);
  console.log(`- events: ${result.eventIds.join(", ")}`);
  for (const file of result.files) {
    console.log(`- wrote: ${file}`);
  }
}

export const command = defineCommand({
  name: "create-requirement",
  summary: "Add a requirement and its acceptance criteria to a feature.",
  options: [
    { name: "feature", value: "ID", description: "The feature the requirement belongs to, such as FEAT-001.", required: true },
    { name: "description", value: "TEXT", description: "The requirement's text.", required: true },
    { name: "acceptance-criterion-text", value: "TEXT", description: "An acceptance criterion of the requirement. Give at least one.", repeatable: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  run: main,
});

runIfMain(import.meta.url, command);
