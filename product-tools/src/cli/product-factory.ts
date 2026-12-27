#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { EVENT_FORMAT_VERSION } from "../schemas/events.js";
import { packageInfo } from "../util/packageInfo.js";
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
  "move-acceptance-criterion": () => import("./move-acceptance-criterion.js"),
  "move-test": () => import("./move-test.js"),
  "deprecate-feature": () => import("./deprecate-feature.js"),
  "deprecate-requirement": () => import("./deprecate-requirement.js"),
  "deprecate-acceptance-criterion": () => import("./deprecate-acceptance-criterion.js"),
  "deprecate-test": () => import("./deprecate-test.js"),
  "set-feature-status": () => import("./set-feature-status.js"),
  "set-capability-status": () => import("./set-capability-status.js"),
  "create-work-package": () => import("./create-work-package.js"),
  "change-work-package": () => import("./change-work-package.js"),
  "add-work-package-dependency": () => import("./add-work-package-dependency.js"),
  "remove-work-package-dependency": () => import("./remove-work-package-dependency.js"),
  "add-work-package-context": () => import("./add-work-package-context.js"),
  "remove-work-package-context": () => import("./remove-work-package-context.js"),
  "create-deliverable": () => import("./create-deliverable.js"),
  "change-deliverable": () => import("./change-deliverable.js"),
  "move-deliverable": () => import("./move-deliverable.js"),
  "add-deliverable-criterion": () => import("./add-deliverable-criterion.js"),
  "remove-deliverable-criterion": () => import("./remove-deliverable-criterion.js"),
  "move-deliverable-criterion": () => import("./move-deliverable-criterion.js"),
  "update-deliverable-criterion": () => import("./update-deliverable-criterion.js"),
  "set-deliverable-status": () => import("./set-deliverable-status.js"),
  "deliver-work-package": () => import("./deliver-work-package.js"),
  "deprecate-deliverable": () => import("./deprecate-deliverable.js"),
  "add-todo": () => import("./add-todo.js"),
  "change-todo": () => import("./change-todo.js"),
  "complete-todo": () => import("./complete-todo.js"),
  "reopen-todo": () => import("./reopen-todo.js"),
  "drop-todo": () => import("./drop-todo.js"),
  "recover-todo": () => import("./recover-todo.js"),
  "list-todos": () => import("./list-todos.js"),
  "validate-events": () => import("./validate-events.js"),
  rebuild: () => import("./rebuild.js"),
  "project-model": () => import("./project-model.js"),
  "branch-delta": () => import("./branch-delta.js"),
  "reconcile-events": () => import("./reconcile-events.js"),
  "derive-work-packages": () => import("./derive-work-packages.js"),
  "test-results": () => import("./test-results.js"),
  "record-test-run": () => import("./record-test-run.js"),
  "fetch-test-results": () => import("./fetch-test-results.js"),
  review: () => import("../../../product-ui/src/server/cli.js"),
};

export const SUB_COMMAND_NAMES = Object.keys(SUB_COMMANDS);

export { packageInfo, type PackageInfo } from "../util/packageInfo.js";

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
