#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { reportFolders } from "./folders.js";
import { writeBranchDeltaArtifacts } from "../delta/writeBranchDeltaArtifacts.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await writeBranchDeltaArtifacts({
    baseBranch: requiredArg(args, "base"),
    ...reportFolders(singleArg(args, "events-root"), singleArg(args, "output-root") ?? singleArg(args, "model-root")),
  });

  console.log(`Wrote branch delta YAML to ${result.yamlPath}`);
  console.log(`Wrote branch delta markdown to ${result.markdownPath}`);

  const format = singleArg(args, "format");
  if (!format) {
    return;
  }

  const output = singleArg(args, "output");
  const rendered = renderReport(result.report, format);

  if (output) {
    const outputPath = path.resolve(process.cwd(), output);
    await writeFile(outputPath, rendered, "utf8");
    console.log(`Wrote branch delta report to ${outputPath}`);
    return;
  }

  process.stdout.write(rendered);
  if (!rendered.endsWith("\n")) {
    process.stdout.write("\n");
  }
}

function renderReport(report: Awaited<ReturnType<typeof writeBranchDeltaArtifacts>>["report"], format: string): string {
  switch (format) {
    case "yaml":
      return YAML.stringify(report);
    case "json":
      return `${JSON.stringify(report, null, 2)}\n`;
    case "text":
      return [
        `Base branch: ${report.base_branch}`,
        `Current branch: ${report.current_branch}`,
        `Product: ${report.product_id}`,
        `Events root: ${report.events_root}`,
        `Base events: ${report.base_event_count}`,
        `Current events: ${report.current_event_count}`,
        `Branch-only events: ${report.branch_only_event_count}`,
        ...report.branch_only_events.map((event) => `- ${event.event_id} ${event.event_type} ${event.file_path}`),
        "",
      ].join("\n");
    default:
      throw new Error(`Unsupported format '${format}'. Expected yaml, json, or text.`);
  }
}

export const command = defineCommand({
  name: "branch-delta",
  summary: "Report the product events on this branch that the base branch does not have.",
  options: [
    { name: "base", value: "BRANCH", description: "The branch to compare with, such as main or origin/main.", required: true },
    { name: "events-root", value: "FOLDER", description: "The product events folder. Defaults to the configured one." },
    { name: "output-root", value: "FOLDER", description: "Where to write the reports. Defaults to the configured branch-delta folder." },
    { name: "model-root", value: "FOLDER", description: "The same as --output-root; kept for earlier scripts." },
    { name: "format", value: "yaml|json|text", description: "Also print the report in this format." },
    { name: "output", value: "FILE", description: "With --format, write the printed report to this file instead." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
