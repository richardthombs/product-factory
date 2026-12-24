// SPDX-License-Identifier: GPL-3.0-or-later
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { OptionSpec, ParsedArgs } from "../../../../product-tools/src/cli/args.js";
import { CHANGE_COMMANDS, type ChangeCommandSpec } from "../../../../product-tools/src/cli/changeCommands.js";
import type { ProjectionStore } from "../projectionStore.js";

/** Options a change tool does not take: the server supplies the folders, and every change made through MCP is made by an agent. */
const SUPPLIED_BY_SERVER = new Set(["events-root", "model-root", "repository-root", "actor-type", "help"]);

/** The tool for a command: its name with underscores, such as create_feature for create-feature. */
export function toolName(command: string): string {
  return command.replaceAll("-", "_");
}

/** The options of a command that its tool takes as arguments. */
export function toolOptions(spec: ChangeCommandSpec): OptionSpec[] {
  return spec.options.filter((option) => !SUPPLIED_BY_SERVER.has(option.name) && !option.commandLineOnly);
}

/** A tool argument for each option: a string, a list for an option that may repeat, or true or false for a flag. */
export function inputSchemaOf(spec: ChangeCommandSpec) {
  const shape: Record<string, z.ZodType> = {};
  for (const option of toolOptions(spec)) {
    const base = !option.value ? z.boolean() : option.repeatable ? z.array(z.string()) : z.string();
    const described = base.describe(option.description);
    shape[toolName(option.name)] = option.required ? described : described.optional();
  }
  return z.object(shape);
}

/** The arguments given to a tool, as the command's parsed options, with the options the server supplies. */
export function parsedArgsOf(spec: ChangeCommandSpec, input: Record<string, unknown>, supplied: Record<string, string>): ParsedArgs {
  const args = { _: [] as string[] } as ParsedArgs;
  for (const option of toolOptions(spec)) {
    const value = input[toolName(option.name)];
    if (value === undefined || value === false) continue;
    args[option.name] = value === true ? [] : Array.isArray(value) ? value.map(String) : [String(value)];
  }
  for (const [name, value] of Object.entries(supplied)) {
    args[name] = [value];
  }
  return args;
}

/** A command's result with snake_case names, as the query tools use: featureId becomes feature_id. */
export function snakeCase(result: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(result).map(([key, value]) => [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), value]));
}

/** Runs changes one at a time, so that changes requested at the same moment never receive the same id. */
export function createChangeQueue(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const next = last.then(work, work);
    last = next.catch(() => undefined);
    return next;
  };
}

export type ChangeToolsOptions = {
  store: ProjectionStore;
  /** The folders the commands write to. The model folder is worked out when a change is made. */
  folders: () => { eventsRoot: string; modelRoot: string };
  queue: <T>(work: () => Promise<T>) => Promise<T>;
};

/**
 * One tool for each command that creates, changes, moves or deprecates an
 * entity or sets a status. Each runs the command's own code, so it writes the
 * same events, with the same checks and refusals, rebuilds product-model/ and
 * notifies open pages, just as the command does.
 */
export function registerChangeTools(server: McpServer, options: ChangeToolsOptions): void {
  for (const spec of CHANGE_COMMANDS) {
    server.registerTool(
      toolName(spec.name),
      {
        description: `${spec.summary}${spec.details ? ` ${spec.details}` : ""} Works like the ${spec.name} command, writing one product event and rebuilding product-model/.`,
        inputSchema: inputSchemaOf(spec),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async (input: Record<string, unknown>) => {
        try {
          const folders = options.folders();
          const result = await options.queue(() => spec.execute(parsedArgsOf(spec, input, { "events-root": folders.eventsRoot, "model-root": folders.modelRoot, "actor-type": "agent" })));
          options.store.invalidate();
          const value = snakeCase(result);
          return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
        } catch (error) {
          // A refusal by the command, reported in its own words.
          return { content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }], isError: true };
        }
      },
    );
  }
}
