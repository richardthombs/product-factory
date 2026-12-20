#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { reportFolders } from "./folders.js";
import { writeWorkPackageArtifacts } from "../work-packages/writeWorkPackageArtifacts.js";

async function main(args: ParsedArgs): Promise<void> {
  const result = await writeWorkPackageArtifacts({
    baseBranch: requiredArg(args, "base"),
    ...reportFolders(singleArg(args, "events-root"), singleArg(args, "output-root") ?? singleArg(args, "model-root")),
  });

  console.log(`Wrote work-package YAML to ${result.yamlPath}`);
  console.log(`Wrote work-package markdown to ${result.markdownPath}`);

  const format = singleArg(args, "format");
  if (!format) {
    return;
  }

  const output = singleArg(args, "output");
  const rendered = renderReport(result.report, format);

  if (output) {
    const outputPath = path.resolve(process.cwd(), output);
    await writeFile(outputPath, rendered, "utf8");
    console.log(`Wrote work-package report to ${outputPath}`);
    return;
  }

  process.stdout.write(rendered);
  if (!rendered.endsWith("\n")) {
    process.stdout.write("\n");
  }
}

function renderReport(report: Awaited<ReturnType<typeof writeWorkPackageArtifacts>>["report"], format: string): string {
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
        `Branch-only events: ${report.source_branch_delta.branch_only_event_count}`,
        `Change categories: ${report.source_branch_delta.change_categories.join(", ") || "none"}`,
        `Work packages: ${report.work_packages.length}`,
        ...report.work_packages.map((workPackage) => `- ${workPackage.work_package_id} ${workPackage.title}`),
        "",
      ].join("\n");
    default:
      throw new Error(`Unsupported format '${format}'. Expected yaml, json, or text.`);
  }
}

export const command = defineCommand({
  name: "derive-work-packages",
  summary: "Turn this branch's product changes into implementation work packages, grouped by feature.",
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
