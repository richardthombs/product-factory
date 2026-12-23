// SPDX-License-Identifier: GPL-3.0-or-later
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** One option a sub-command accepts. */
export type OptionSpec = {
  name: string;
  /** What the value is, shown in help, such as "ID". Leave out for a flag that takes no value. */
  value?: string;
  description: string;
  required?: boolean;
  /** The option may be given more than once. */
  repeatable?: boolean;
  /** Only for the command line, such as an option naming a file to read; MCP tools do not take it. */
  commandLineOnly?: boolean;
};

/** A value given by position rather than by name. */
export type PositionalSpec = { name: string; description: string };

export type CommandSpec = {
  /** The sub-command's name, such as "create-capability". */
  name: string;
  /** One line describing what it does, shown in the list of sub-commands. */
  summary: string;
  /** More explanation, shown in the sub-command's own help. */
  details?: string;
  options: OptionSpec[];
  /** Optional values given by position, in order. */
  positionals?: PositionalSpec[];
  /** Runs the sub-command. Returns its exit code, or nothing for success. */
  run: (args: ParsedArgs) => Promise<number | void>;
  /**
   * For commands that change the product model: makes the change and returns
   * what the command reports, without printing. The MCP server's change tools call it.
   */
  execute?: (args: ParsedArgs) => Promise<object>;
};

/** Option values by name, each a list because some options may repeat; flags have an empty list. */
export type ParsedArgs = Record<string, string[]> & { _: string[] };

/** A problem with how a command was called, as opposed to a problem while it ran. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export const HELP_OPTION: OptionSpec = { name: "help", description: "Show this help and exit." };

/** Options shared by every command that writes product events. */
export const EVENT_WRITER_OPTIONS: OptionSpec[] = [
  { name: "actor-type", value: "agent|human|system", description: "Who made the change. Defaults to agent." },
  { name: "actor-id", value: "ID", description: "Which agent or person made the change." },
  { name: "change-proposal-id", value: "ID", description: "The change proposal the event belongs to." },
  { name: "conversation-id", value: "ID", description: "The conversation the change came from." },
  { name: "occurred-at", value: "TIMESTAMP", description: "When the change happened, as a UTC timestamp ending in Z. Defaults to now." },
  { name: "events-root", value: "FOLDER", description: "The product events folder. Defaults to the configured one." },
  { name: "model-root", value: "FOLDER", description: "The product model folder. Defaults to the configured one." },
];

export function defineCommand(spec: CommandSpec): CommandSpec {
  return spec;
}

/** Reads argv against a command's options. Throws UsageError for anything it does not accept. */
export function parseCommandArgs(spec: CommandSpec, argv: string[]): ParsedArgs {
  const options = new Map([...spec.options, HELP_OPTION].map((option) => [option.name, option]));
  const parsed = { _: [] as string[] } as ParsedArgs;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      if (parsed._.length >= (spec.positionals?.length ?? 0)) {
        throw new UsageError(`Unexpected argument '${token}'. Run product-factory ${spec.name} --help to see what it accepts.`);
      }
      parsed._.push(token);
      continue;
    }

    const name = token.slice(2);
    const option = options.get(name);
    if (!option) {
      throw new UsageError(`Unknown option --${name}. Run product-factory ${spec.name} --help to see what it accepts.`);
    }
    if (parsed[name] && !option.repeatable) {
      throw new UsageError(`Argument --${name} may only be provided once`);
    }
    if (option.value === undefined) {
      parsed[name] = [];
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.length === 0 || value.startsWith("--")) {
      throw new UsageError(`Missing value for --${name}`);
    }
    (parsed[name] ??= []).push(value);
    index += 1;
  }

  if (!parsed.help) {
    for (const option of spec.options.filter((candidate) => candidate.required)) {
      if (!parsed[option.name]) {
        throw new UsageError(`Missing required argument --${option.name}`);
      }
    }
  }
  return parsed;
}

/** The single value of an option, or undefined when it was not given. */
export function singleArg(args: ParsedArgs, name: string): string | undefined {
  return args[name]?.[0];
}

/** The single value of an option the spec marks as required. */
export function requiredArg(args: ParsedArgs, name: string): string {
  const value = singleArg(args, name);
  if (value === undefined) {
    throw new UsageError(`Missing required argument --${name}`);
  }
  return value;
}

/** Whether a flag was given. */
export function hasFlag(args: ParsedArgs, name: string): boolean {
  return args[name] !== undefined;
}

/** The help text for a sub-command. */
export function commandHelp(spec: CommandSpec): string {
  const positionals = (spec.positionals ?? []).map((positional) => ` [${positional.name}]`).join("");
  const lines = [`Usage: product-factory ${spec.name}${spec.options.length > 0 ? " [options]" : ""}${positionals}`, "", spec.summary];
  if (spec.details) {
    lines.push("", spec.details);
  }
  if (spec.positionals && spec.positionals.length > 0) {
    lines.push("", "Arguments:");
    lines.push(...table(spec.positionals.map((positional) => [positional.name, positional.description])));
  }
  lines.push("", "Options:");
  lines.push(
    ...table(
      [...spec.options, HELP_OPTION].map((option) => [
        `--${option.name}${option.value ? ` <${option.value}>` : ""}`,
        `${option.required ? "Required. " : ""}${option.description}${option.repeatable ? " May be repeated." : ""}`,
      ]),
    ),
  );
  return `${lines.join("\n")}\n`;
}

function table(rows: string[][]): string[] {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`);
}

export type CommandIo = {
  out: (text: string) => void;
  err: (text: string) => void;
};

const processIo: CommandIo = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
};

/**
 * Runs a sub-command with its arguments and returns its exit code: 0 for
 * success, and 1 for a usage problem or an error, whose message is written to
 * standard error.
 */
export async function executeCommand(spec: CommandSpec, argv: string[], io: CommandIo = processIo): Promise<number> {
  try {
    const args = parseCommandArgs(spec, argv);
    if (hasFlag(args, "help")) {
      io.out(commandHelp(spec));
      return 0;
    }
    return (await spec.run(args)) ?? 0;
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

/** Whether a module is the script Node was started with, rather than imported by another. */
export function isMainModule(importMetaUrl: string): boolean {
  const script = process.argv[1];
  if (!script) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(importMetaUrl)) === realpathSync(script);
  } catch {
    return false;
  }
}

/** Runs a sub-command when its module is started directly, as this repository's npm scripts do. */
export function runIfMain(importMetaUrl: string, spec: CommandSpec): void {
  if (isMainModule(importMetaUrl)) {
    void executeCommand(spec, process.argv.slice(2)).then((code) => {
      process.exitCode = code;
    });
  }
}
