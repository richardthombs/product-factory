#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, hasFlag, runIfMain, type ParsedArgs, singleArg } from "./args.js";
import { init, type InitOptions } from "../init/init.js";
import { askInitChoices } from "../init/interactive.js";

async function main(args: ParsedArgs): Promise<void> {
  let options: InitOptions = {
    name: singleArg(args, "name"),
    description: singleArg(args, "description"),
    ci: singleArg(args, "ci"),
    platforms: args.platform,
    testResultsSource: hasFlag(args, "no-test-results-source") ? false : undefined,
    replaceEditedBlocks: hasFlag(args, "replace-edited-blocks"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    actorId: singleArg(args, "actor-id"),
    occurredAt: singleArg(args, "occurred-at"),
  };
  // Standard input is read only when asked to, so init never waits for input otherwise.
  if (hasFlag(args, "interactive")) {
    options = await askInitChoices(options, process.stdin, process.stdout);
  }
  const result = await init(options);

  if (result.changes.length === 0) {
    console.log(`Nothing to do: Product Factory is already set up in ${result.root}.`);
  } else {
    console.log(`Set up Product Factory in ${result.root}:`);
    for (const change of result.changes) {
      console.log(`- ${change}`);
    }
  }
  for (const warning of result.warnings) {
    console.warn(`Warning: ${warning}`);
  }
  if (result.notes.length > 0) {
    console.log("To do by hand:");
    for (const note of result.notes) {
      console.log(`- ${note}`);
    }
  }
}

export const command = defineCommand({
  name: "init",
  summary: "Add Product Factory to an existing Git repository: folders, agent instructions, line-ending and ignore rules, a pre-push check, a pinned version, and optionally the product, expected platforms and a CI pipeline.",
  options: [
    { name: "name", value: "TEXT", description: "Record the product with this name. Needs --description, and a repository without product events." },
    { name: "description", value: "TEXT", description: "The product's description, with --name." },
    { name: "platform", value: "linux|windows|macos", repeatable: true, description: "A platform test results are expected from, recorded in product-factory.config.json." },
    { name: "ci", value: "github-actions|azure-pipelines", description: "Write a pipeline for this CI system, and add a test result source that finds the results it keeps." },
    { name: "no-test-results-source", description: "With --ci, write the pipeline but add no test result source." },
    { name: "interactive", description: "Ask about each choice not given as an option." },
    { name: "replace-edited-blocks", description: "Replace Product Factory's blocks even where they were edited by hand." },
    { name: "actor-type", value: "agent|human|system", description: "Who recorded the product. Defaults to agent." },
    { name: "actor-id", value: "ID", description: "Which agent or person recorded the product." },
    { name: "occurred-at", value: "TIMESTAMP", description: "When the product was recorded, as a UTC timestamp ending in Z. Defaults to now." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
