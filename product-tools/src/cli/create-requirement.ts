#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { createRequirement } from "../commands/createRequirement.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await createRequirement({
    featureId: requiredArg(args, "feature"),
    description: requiredArg(args, "description"),
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });

  console.log("Created proposed requirement change.");
  console.log(`- requirement: ${result.requirementId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "create-requirement",
  summary: "Add a requirement to a feature. Add its acceptance criteria with create-acceptance-criterion.",
  options: [
    { name: "feature", value: "ID", description: "The feature the requirement belongs to, such as FEAT-001.", required: true },
    { name: "description", value: "TEXT", description: "The requirement's text.", required: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  run: main,
});

runIfMain(import.meta.url, command);
