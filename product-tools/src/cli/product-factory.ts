#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EVENT_FORMAT_VERSION } from "../schemas/events.js";
import { executeCommand, isMainModule, type CommandIo, type CommandSpec } from "./args.js";

type CommandModule = { command: CommandSpec };

/** Every sub-command of product-factory, loaded only when it is used. */
const SUB_COMMANDS: Record<string, () => Promise<CommandModule>> = {
  init: () => import("./init.js"),
  check: () => import("./check.js"),
  "create-product": () => import("./create-product.js"),
  "create-capability": () => import("./create-capability.js"),
  "create-feature": () => import("./create-feature.js"),
  "create-requirement": () => import("./create-requirement.js"),
  "create-acceptance-criterion": () => import("./create-acceptance-criterion.js"),
  "create-test": () => import("./create-test.js"),
  "change-product": () => import("./change-product.js"),
  "change-capability": () => import("./change-capability.js"),
  "change-feature": () => import("./change-feature.js"),
  "change-requirement": () => import("./change-requirement.js"),
  "change-acceptance-criterion": () => import("./change-acceptance-criterion.js"),
  "change-test": () => import("./change-test.js"),
  "move-feature": () => import("./move-feature.js"),
  "move-requirement": () => import("./move-requirement.js"),
  "deprecate-feature": () => import("./deprecate-feature.js"),
  "deprecate-requirement": () => import("./deprecate-requirement.js"),
  "deprecate-acceptance-criterion": () => import("./deprecate-acceptance-criterion.js"),
  "deprecate-test": () => import("./deprecate-test.js"),
  "set-feature-status": () => import("./set-feature-status.js"),
  "set-capability-status": () => import("./set-capability-status.js"),
  "validate-events": () => import("./validate-events.js"),
  rebuild: () => import("./rebuild.js"),
  "project-model": () => import("./project-model.js"),
  "branch-delta": () => import("./branch-delta.js"),
  "reconcile-events": () => import("./reconcile-events.js"),
  "derive-work-packages": () => import("./derive-work-packages.js"),
  "test-results": () => import("./test-results.js"),
  "fetch-test-results": () => import("./fetch-test-results.js"),
  review: () => import("../../../product-ui/src/server/cli.js"),
};

export const SUB_COMMAND_NAMES = Object.keys(SUB_COMMANDS);

export type PackageInfo = { name: string; version: string; engines?: { node?: string } };

/** The package.json of Product Factory, found by walking up from this file, in the source tree or in dist. */
export function packageInfo(): PackageInfo {
  let folder = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    try {
      const info = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")) as PackageInfo;
      if (info.name === "@richardthombs/product-factory") {
        return info;
      }
    } catch {
      // No package.json here; keep looking.
    }
    const parent = path.dirname(folder);
    if (parent === folder) {
      throw new Error("Could not find the package.json of @richardthombs/product-factory");
    }
    folder = parent;
  }
}

/** Loads a sub-command by name, or returns undefined if there is none. */
export async function loadSubCommand(name: string): Promise<CommandSpec | undefined> {
  return Object.hasOwn(SUB_COMMANDS, name) ? (await SUB_COMMANDS[name]()).command : undefined;
}

async function mainHelp(): Promise<string> {
  const commands = await Promise.all(SUB_COMMAND_NAMES.map(async (name) => [name, (await loadSubCommand(name))!.summary]));
  const width = Math.max(...commands.map(([name]) => name.length));
  return [
    "Usage: product-factory <sub-command> [options]",
    "",
    "Records how a product is meant to behave as events, and keeps a model of it generated from them.",
    "",
    "Sub-commands:",
    ...commands.map(([name, summary]) => `  ${name.padEnd(width)}  ${summary}`),
    "",
    "Options:",
    "  --help     Show this help and exit.",
    "  --version  Show the version, and the newest event format version this release reads and writes.",
    "",
    "Run product-factory <sub-command> --help to see a sub-command's options.",
    "",
  ].join("\n");
}

const processIo: CommandIo = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
};

/** Runs product-factory with its arguments and returns the exit code. */
export async function runProductFactory(argv: string[], io: CommandIo = processIo): Promise<number> {
  const [first, ...rest] = argv;
  if (first === "--help" || first === "-h") {
    io.out(await mainHelp());
    return 0;
  }
  if (first === undefined) {
    io.err(await mainHelp());
    return 1;
  }
  if (first === "--version") {
    // The first line is exactly the package version, so scripts can read it.
    io.out(`${packageInfo().version}\nEvent format version: ${EVENT_FORMAT_VERSION}\n`);
    return 0;
  }
  const command = await loadSubCommand(first);
  if (!command) {
    io.err(`Unknown sub-command '${first}'. Run product-factory --help to see the sub-commands.\n`);
    return 1;
  }
  return executeCommand(command, rest, io);
}

if (isMainModule(import.meta.url)) {
  void runProductFactory(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
