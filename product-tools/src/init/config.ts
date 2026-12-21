// SPDX-License-Identifier: GPL-3.0-or-later
import { CONFIG_FILE_NAME, type GitHubActionsSourceConfig, type Platform } from "../config/config.js";

export type ConfigPlan = {
  /** The new text, when anything changes. */
  text?: string;
  changes: string[];
  /** Why init must stop before changing anything. */
  problem?: string;
};

/**
 * Adds the expected platforms and a test result source to the configuration
 * file, creating it if needed. Platforms the file already lists differently are
 * never replaced, and a source for the same repository and workflow is never
 * added twice. Everything else in the file is kept.
 */
export function planConfig(
  existing: string | null,
  wanted: { platforms?: Platform[]; source?: GitHubActionsSourceConfig },
  options: { newFileEol: "\n" | "\r\n" },
): ConfigPlan {
  const config: Record<string, unknown> = existing === null ? {} : (JSON.parse(existing) as Record<string, unknown>);
  const testResults = asObject(config.testResults);
  const changes: string[] = [];

  if (wanted.platforms !== undefined && wanted.platforms.length > 0) {
    const current = Array.isArray(testResults.platforms) ? (testResults.platforms as string[]) : [];
    if (current.length > 0 && current.join(",") !== wanted.platforms.join(",")) {
      return {
        changes: [],
        problem:
          `${CONFIG_FILE_NAME} already expects test results from ${current.join(", ")}, so init will not change them to ${wanted.platforms.join(", ")}. ` +
          `Change testResults.platforms in ${CONFIG_FILE_NAME} by hand, or run init without --platform.`,
      };
    }
    if (current.length === 0) {
      testResults.platforms = [...wanted.platforms];
      changes.push(`Set the platforms test results are expected from to ${wanted.platforms.join(", ")} in ${CONFIG_FILE_NAME}.`);
    }
  }

  if (wanted.source !== undefined) {
    const sources = Array.isArray(testResults.sources) ? (testResults.sources as Array<Record<string, unknown>>) : [];
    const source = wanted.source;
    const present = sources.some((existingSource) => existingSource.type === source.type && existingSource.repository === source.repository && existingSource.workflow === source.workflow);
    if (!present) {
      const names = new Set(sources.map((existingSource) => existingSource.name));
      let name = source.name;
      for (let counter = 2; names.has(name); counter += 1) {
        name = `${source.name}-${counter}`;
      }
      testResults.sources = [...sources, { ...source, name }];
      changes.push(`Added the ${source.type} test result source ${name}, for ${source.repository}, to ${CONFIG_FILE_NAME}, so fetch-test-results finds the workflow's results.`);
    }
  }

  if (changes.length === 0) {
    return { changes };
  }
  config.testResults = testResults;
  const indent = existing === null ? "  " : (/^[ \t]*\{\s*?\r?\n([ \t]+)"/.exec(existing)?.[1] ?? "  ");
  const eol = existing === null ? options.newFileEol : existing.includes("\r\n") ? "\r\n" : "\n";
  const text = `${JSON.stringify(config, null, indent).replace(/\n/g, eol)}${eol}`;
  return { text, changes: existing === null ? [`Created ${CONFIG_FILE_NAME}.`, ...changes] : changes };
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}
