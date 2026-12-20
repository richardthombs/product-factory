#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { createTest } from "../commands/createTest.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await createTest({
    acceptanceCriterionId: requiredArg(args, "acceptance-criterion"),
    description: requiredArg(args, "description"),
    excludedPlatforms: args["exclude-platform"],
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  });

  console.log("Created test scenario.");
  console.log(`- test: ${result.testId}`);
  console.log(`- acceptance criterion: ${result.acceptanceCriterionId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
  console.log(`Mark the test code that implements this scenario with [${result.testId}].`);
}

export const command = defineCommand({
  name: "create-test",
  summary: "Add a test scenario to an acceptance criterion.",
  options: [
    { name: "acceptance-criterion", value: "ID", description: "The acceptance criterion the scenario tests, such as AC-001.", required: true },
    { name: "description", value: "TEXT", description: "What the scenario checks.", required: true },
    { name: "exclude-platform", value: "PLATFORM", description: "A platform the scenario cannot apply to: linux, windows or macos.", repeatable: true },
    ...EVENT_WRITER_OPTIONS,
  ],
  run: main,
});

runIfMain(import.meta.url, command);
