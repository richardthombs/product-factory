#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg, hasFlag } from "./args.js";
import { commandFolders } from "./folders.js";
import { changeTest } from "../commands/changeTest.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  // --no-excluded-platforms takes no value: the scenario applies to every platform again.
  const includeAll = hasFlag(args, "no-excluded-platforms");
  if (includeAll && args["exclude-platform"]) {
    throw new Error("Use either --exclude-platform or --no-excluded-platforms, not both");
  }
  return changeTest({
    testId: requiredArg(args, "test"),
    description: singleArg(args, "description"),
    excludedPlatforms: includeAll ? [] : args["exclude-platform"],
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

  console.log("Created test change event.");
  console.log(`- test: ${result.testId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
  if (result.invalidatedTestIds.length > 0) {
    console.log(`- needs re-run: ${result.invalidatedTestIds.join(", ")}, whose earlier results no longer count`);
  }
}

export const command = defineCommand({
  name: "change-test",
  summary: "Change a test scenario's description or excluded platforms.",
  options: [
    { name: "test", value: "ID", description: "The test scenario to change, such as TEST-001.", required: true },
    { name: "description", value: "TEXT", description: "The new description." },
    { name: "exclude-platform", value: "PLATFORM", description: "A platform the scenario cannot apply to: linux, windows or macos. Replaces the current exclusions.", repeatable: true },
    { name: "no-excluded-platforms", description: "Make the scenario apply to every platform again." },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
