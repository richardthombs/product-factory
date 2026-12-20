// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { resolveWorkspace, type Workspace } from "../config/workspace.js";

/** The events folder a command uses: the one given as an option, otherwise the configured one. */
export function eventsFolder(eventsArg: string | undefined, cwd: string = process.cwd()): string {
  return eventsArg ? path.resolve(cwd, eventsArg) : resolveWorkspace(cwd).productEvents;
}

/**
 * The events and model folders a command uses: those given as options, relative
 * to the current folder, otherwise the repository's configured folders. The
 * configuration is read only when an option is missing.
 */
export function commandFolders(eventsArg: string | undefined, modelArg: string | undefined, cwd: string = process.cwd()): { eventsRoot: string; modelRoot: string } {
  let workspace: Workspace | undefined;
  const fromWorkspace = () => (workspace ??= resolveWorkspace(cwd));
  return {
    eventsRoot: eventsArg ? path.resolve(cwd, eventsArg) : fromWorkspace().productEvents,
    modelRoot: modelArg ? path.resolve(cwd, modelArg) : fromWorkspace().productModel,
  };
}

/**
 * The folders for commands that compare branches and write reports: the events
 * folder, and the folder reports are written to, from options relative to the
 * current folder or from the configuration. They run in the repository root,
 * so their reports are the same from any subfolder.
 */
export function reportFolders(eventsArg: string | undefined, outputArg: string | undefined, cwd: string = process.cwd()): { cwd: string; eventsRoot: string; outputRoot: string } {
  const workspace = resolveWorkspace(cwd);
  return {
    cwd: workspace.root,
    eventsRoot: eventsArg ? path.resolve(cwd, eventsArg) : workspace.productEvents,
    outputRoot: outputArg ? path.resolve(cwd, outputArg) : workspace.branchDelta,
  };
}
