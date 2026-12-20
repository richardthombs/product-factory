#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs } from "./args.js";
import { commandFolders } from "./folders.js";
import { projectModel } from "../projection/projectModel.js";

async function main(args: ParsedArgs): Promise<void> {
  const [eventsArg, modelArg] = args._;
  const { eventsRoot, modelRoot } = commandFolders(eventsArg, modelArg);
  const summary = await projectModel(eventsRoot, modelRoot);

  console.log(`Projected ${summary.eventCount} event(s) into ${modelRoot}.`);
  console.log(`- capabilities: ${summary.capabilityCount}`);
  console.log(`- features: ${summary.featureCount}`);
  console.log(`- requirements: ${summary.requirementCount}`);
  console.log(`- acceptance criteria: ${summary.acceptanceCriterionCount}`);
  console.log(`- last event: ${summary.lastEventId} @ ${summary.lastOccurredAt}`);
}

export const command = defineCommand({
  name: "project-model",
  summary: "Regenerate the product model from the product events.",
  options: [],
  positionals: [
    { name: "events-folder", description: "The product events folder. Defaults to the configured one." },
    { name: "model-folder", description: "The product model folder. Defaults to the configured one." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
