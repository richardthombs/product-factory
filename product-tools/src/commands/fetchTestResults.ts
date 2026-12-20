// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { CONFIG_FILE_NAME } from "../config/config.js";
import { resolveWorkspace, workspaceAt } from "../config/workspace.js";
import { NOTIFICATION_SCHEMA_VERSION } from "../notifications/messages.js";
import { publishNotification } from "../notifications/publish.js";
import { fetchTestResults } from "../testResults/fetchTestResults.js";
import { repositoryRootForEvents } from "../util/repositoryRoot.js";

export type FetchTestResultsCliOptions = {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  cwd?: string;
  log?: (line: string) => void;
};

/**
 * product-factory fetch-test-results: copies test runs from the sources in the
 * configuration file into test-events. Returns the exit code: 0 when every
 * source was read, or there were none, and 1 when any source failed.
 */
export async function runFetchTestResults(argv: string[], options: FetchTestResultsCliOptions = {}): Promise<number> {
  const log = options.log ?? ((line: string) => console.log(line));
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const args = parseArgs(argv);
  // With --events-root, the repository is the one holding those events.
  const workspace = args["events-root"] ? workspaceAt(repositoryRootForEvents(path.resolve(cwd, args["events-root"])), cwd, env) : resolveWorkspace(cwd, env);
  const repositoryRoot = workspace.root;
  const config = workspace.config;
  if (config.testResults.sources.length === 0) {
    log(`No test result sources are configured in ${CONFIG_FILE_NAME}, so there is nothing to fetch.`);
    return 0;
  }

  const testEventsDir = args["test-events-dir"] ? path.resolve(cwd, args["test-events-dir"]) : workspace.testEvents;
  const reports = await fetchTestResults({ repositoryRoot, testEventsDir, config, env, fetch: options.fetch });
  for (const report of reports) {
    const label = `${report.name} (${report.type})`;
    if (report.error) {
      log(`- ${label}: failed. ${report.error}`);
      continue;
    }
    log(`- ${label}: imported ${report.imported.length} run(s), ${report.alreadyPresent} already present.`);
    if (report.note) {
      log(`  ${report.note}`);
    }
    for (const skipped of report.skipped) {
      log(`  Skipped ${skipped.file}: ${skipped.reason}.`);
    }
  }
  // Tell a running review UI about the new results. This gives up quietly, within 200 milliseconds, if nothing is listening.
  const imported = reports.flatMap((report) => report.imported);
  if (imported.length > 0) {
    await publishNotification({
      schema_version: NOTIFICATION_SCHEMA_VERSION,
      type: "test_runs_imported",
      repository_root: repositoryRoot,
      run_ids: imported,
    });
  }

  const failed = reports.filter((report) => report.error !== null).length;
  if (failed > 0) {
    log(`${failed} of ${reports.length} source(s) failed.${reports.length > failed ? " Results from the others were still imported." : ""}`);
    return 1;
  }
  return 0;
}

function parseArgs(argv: string[]): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) {
    const token = argv[index];
    const value = argv[index + 1];
    if (!token.startsWith("--") || value === undefined || !["events-root", "test-events-dir"].includes(token.slice(2))) {
      throw new Error(`Unexpected argument '${token}'. Expected --events-root or --test-events-dir with a value`);
    }
    parsed[token.slice(2)] = value;
  }
  return parsed;
}
