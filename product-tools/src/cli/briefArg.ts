// SPDX-License-Identifier: GPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { type OptionSpec, type ParsedArgs, singleArg, UsageError } from "./args.js";

/** The --brief and --brief-file options of create-work-package and change-work-package. */
export function briefOptions(description: string): OptionSpec[] {
  return [
    { name: "brief", value: "MARKDOWN", description },
    {
      name: "brief-file",
      value: "FILE",
      description: "A file holding the brief, in place of --brief. Use it for a brief of more than one line: on Windows, npx cuts an argument off at its first line break.",
      commandLineOnly: true,
    },
  ];
}

/**
 * The brief given with --brief or read from --brief-file, or undefined when
 * neither is given. Windows line endings in the file become plain line breaks.
 */
export async function briefArg(args: ParsedArgs): Promise<string | undefined> {
  const brief = singleArg(args, "brief");
  const briefFile = singleArg(args, "brief-file");
  if (brief !== undefined && briefFile !== undefined) {
    throw new UsageError("Give only one of --brief and --brief-file.");
  }
  if (briefFile === undefined) {
    return brief;
  }
  try {
    return (await readFile(briefFile, "utf8")).replace(/\r\n?/g, "\n");
  } catch (error) {
    throw new UsageError(`Could not read --brief-file ${briefFile}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
