#!/usr/bin/env node
import path from "node:path";
import { changeTest } from "../commands/changeTest.js";

async function main(): Promise<void> {
  // --no-excluded-platforms takes no value: the scenario applies to every platform again.
  const argv = process.argv.slice(2);
  const includeAll = argv.includes("--no-excluded-platforms");
  const args = parseArgs(argv.filter((token) => token !== "--no-excluded-platforms"));
  if (includeAll && args["exclude-platform"]) {
    throw new Error("Use either --exclude-platform or --no-excluded-platforms, not both");
  }
  const result = await changeTest({
    testId: requiredArg(args, "test"),
    description: singleArg(args, "description"),
    excludedPlatforms: includeAll ? [] : args["exclude-platform"],
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    eventsRoot: resolveOptionalPath(singleArg(args, "events-root")),
    modelRoot: resolveOptionalPath(singleArg(args, "model-root")),
  });

  console.log("Created test change event.");
  console.log(`- test: ${result.testId}`);
  console.log(`- event: ${result.eventId}`);
  console.log(`- wrote: ${result.file}`);
}

function parseArgs(argv: string[]): Record<string, string[]> {
  const parsed: Record<string, string[]> = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument '${token}'. Expected flags like --description value`);
    }

    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }

    parsed[key] ??= [];
    parsed[key].push(value);
    index += 1;
  }

  return parsed;
}

function requiredArg(args: Record<string, string[]>, key: string): string {
  const value = singleArg(args, key);
  if (!value) {
    throw new Error(`Missing required argument --${key}`);
  }
  return value;
}

function singleArg(args: Record<string, string[]>, key: string): string | undefined {
  const values = args[key];
  if (!values || values.length === 0) {
    return undefined;
  }
  if (values.length > 1) {
    throw new Error(`Argument --${key} may only be provided once`);
  }
  return values[0];
}

function resolveOptionalPath(value: string | undefined): string | undefined {
  return value ? path.resolve(process.cwd(), value) : undefined;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

