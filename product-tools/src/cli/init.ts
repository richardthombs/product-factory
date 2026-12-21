#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, hasFlag, runIfMain, type ParsedArgs, singleArg } from "./args.js";
import { init } from "../init/init.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await init({
    name: singleArg(args, "name"),
    description: singleArg(args, "description"),
    replaceEditedBlocks: hasFlag(args, "replace-edited-blocks"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    actorId: singleArg(args, "actor-id"),
    occurredAt: singleArg(args, "occurred-at"),
  });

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
  summary: "Add Product Factory to an existing Git repository: folders, agent instructions, line-ending and ignore rules, a pre-push check, a pinned version, and optionally the product.",
  options: [
    { name: "name", value: "TEXT", description: "Record the product with this name. Needs --description, and a repository without product events." },
    { name: "description", value: "TEXT", description: "The product's description, with --name." },
    { name: "replace-edited-blocks", description: "Replace Product Factory's blocks even where they were edited by hand." },
    { name: "actor-type", value: "agent|human|system", description: "Who recorded the product. Defaults to agent." },
    { name: "actor-id", value: "ID", description: "Which agent or person recorded the product." },
    { name: "occurred-at", value: "TIMESTAMP", description: "When the product was recorded, as a UTC timestamp ending in Z. Defaults to now." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
