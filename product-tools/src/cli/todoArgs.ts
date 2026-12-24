// SPDX-License-Identifier: GPL-3.0-or-later
import { readFile } from "node:fs/promises";
import path from "node:path";
import { resolveWorkspace } from "../config/workspace.js";
import type { TodoActorOptions, TodoPlaces } from "../todos/todoCommands.js";
import { type OptionSpec, type ParsedArgs, singleArg, UsageError } from "./args.js";

const REPOSITORY_ROOT_OPTION: OptionSpec = {
  name: "repository-root",
  value: "FOLDER",
  description: "The repository whose todos to use. Defaults to the one containing the current folder.",
};

/** Options shared by every command that writes todo events. */
export const TODO_WRITER_OPTIONS: OptionSpec[] = [
  { name: "actor-type", value: "agent|human|system", description: "Who made the change. Defaults to agent." },
  { name: "actor-id", value: "ID", description: "Which agent or person made the change." },
  { name: "occurred-at", value: "TIMESTAMP", description: "When the change happened, as a UTC timestamp ending in Z. Defaults to now." },
  REPOSITORY_ROOT_OPTION,
];

export const REPOSITORY_ROOT_OPTIONS: OptionSpec[] = [REPOSITORY_ROOT_OPTION];

/** The --body and --body-file options of the todo commands. */
export function bodyOptions(description: string): OptionSpec[] {
  return [
    { name: "body", value: "MARKDOWN", description },
    {
      name: "body-file",
      value: "FILE",
      description: "A file holding the body, in place of --body. Use it for a body of more than one line: on Windows, npx cuts an argument off at its first line break.",
      commandLineOnly: true,
    },
  ];
}

/** The body given with --body or read from --body-file, or undefined when neither is given. */
export async function bodyArg(args: ParsedArgs): Promise<string | undefined> {
  const body = singleArg(args, "body");
  const bodyFile = singleArg(args, "body-file");
  if (body !== undefined && bodyFile !== undefined) {
    throw new UsageError("Give only one of --body and --body-file.");
  }
  if (bodyFile === undefined) {
    return body;
  }
  try {
    return (await readFile(bodyFile, "utf8")).replace(/\r\n?/g, "\n");
  } catch (error) {
    throw new UsageError(`Could not read --body-file ${bodyFile}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Where the repository keeps its todos: the one named by --repository-root, or the one containing the current folder. */
export function todoPlaces(args: ParsedArgs, cwd: string = process.cwd()): TodoPlaces {
  const root = singleArg(args, "repository-root");
  const workspace = resolveWorkspace(root ? path.resolve(cwd, root) : cwd);
  return { root: workspace.root, todoEventsRoot: workspace.todoEvents, todoListFile: workspace.todoList };
}

/** Who made the change, from the shared options. */
export function todoActor(args: ParsedArgs): TodoActorOptions {
  return {
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as TodoActorOptions["actorType"],
    occurredAt: singleArg(args, "occurred-at"),
  };
}
