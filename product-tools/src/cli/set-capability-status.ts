#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import { setCapabilityStatus } from "../commands/setCapabilityStatus.js";
import { CAPABILITY_STATUSES } from "../domain/status.js";

/** Makes the change and returns what the command reports, without printing; MCP calls this too. */
async function execute(args: ParsedArgs) {
  return setCapabilityStatus({
    capabilityId: requiredArg(args, "capability"),
    status: requiredArg(args, "status") as Parameters<typeof setCapabilityStatus>[0]["status"],
    reason: singleArg(args, "reason"),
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

  console.log("Created proposed capability status change event.");
  console.log(`- capability: ${result.capabilityId}`);
  console.log(`- status: ${result.status}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

export const command = defineCommand({
  name: "set-capability-status",
  summary: "Change a capability's status.",
  options: [
    { name: "capability", value: "ID", description: "The capability, such as CAP-001.", required: true },
    { name: "status", value: "STATUS", description: `One of: ${CAPABILITY_STATUSES.join(", ")}.`, required: true },
    { name: "reason", value: "TEXT", description: "Why the status changed." },
    ...EVENT_WRITER_OPTIONS,
  ],
  execute,
  run: main,
});

runIfMain(import.meta.url, command);
