#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { changeCapability } from "../commands/changeCapability.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return changeCapability({
    capabilityId: requiredArg(args, "capability"),
    name: singleArg(args, "name"),
    description: singleArg(args, "description"),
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

  console.log("Created proposed capability change event.");
  console.log(`- capability: ${result.capabilityId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "change-capability",
  summary: "Change a capability's name, its description, or both.",
  options: [
    { name: "capability", value: "ID", description: "The capability to change, such as CAP-001.", required: true },
    { name: "name", value: "TEXT", description: "The new name. Leave out to keep the current one." },
    { name: "description", value: "TEXT", description: "The new description. Leave out to keep the current one." },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
