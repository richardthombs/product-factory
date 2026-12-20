#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs } from "./args.js";
import { eventsFolder } from "./folders.js";
import { summarizeEvents, validateEvents } from "../validation/validateEvents.js";

async function main(args: ParsedArgs): Promise<number> {
  const eventsRoot = eventsFolder(args._[0]);
  const { events, errors } = await validateEvents(eventsRoot);

  if (errors.length > 0) {
    console.error(`Event validation failed with ${errors.length} error(s):`);
    for (const error of errors) {
      console.error(`- ${error.path}: ${error.message}`);
    }
    return 1;
  }

  const summary = summarizeEvents(events);
  console.log(`Validated ${events.length} event file(s) successfully.`);
  for (const [eventType, count] of Object.entries(summary)) {
    console.log(`- ${eventType}: ${count}`);
  }
  return 0;
}

export const command = defineCommand({
  name: "validate-events",
  summary: "Check every product event file.",
  options: [],
  positionals: [{ name: "events-folder", description: "The product events folder. Defaults to the configured one." }],
  run: main,
});

runIfMain(import.meta.url, command);
