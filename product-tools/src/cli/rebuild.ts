#!/usr/bin/env node
import { commandFolders } from "./folders.js";
import { rebuildModel } from "../commands/rebuildModel.js";

async function main(): Promise<void> {
  const [eventsArg, modelArg] = process.argv.slice(2);
  const { eventsRoot, modelRoot } = commandFolders(eventsArg, modelArg);
  const summary = await rebuildModel(eventsRoot, modelRoot);

  console.log("Rebuild completed successfully.");
  console.log(`- events: ${summary.eventCount}`);
  console.log(`- capabilities: ${summary.capabilityCount}`);
  console.log(`- features: ${summary.featureCount}`);
  console.log(`- requirements: ${summary.requirementCount}`);
  console.log(`- acceptance criteria: ${summary.acceptanceCriterionCount}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
