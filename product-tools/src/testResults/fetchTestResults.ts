// SPDX-License-Identifier: GPL-3.0-or-later
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FolderSourceConfig, GitHubActionsSourceConfig, ProductFactoryConfig, TestResultSourceConfig } from "../config/config.js";
import { readZipEntries } from "../util/zip.js";
import { validateTestResultEvent, type TestResultEvent } from "./events.js";
import { IMPORTED_FOLDER } from "./reader.js";

/** A test run file offered by a source. */
export type CandidateFile = { name: string; content: string };

export type SkippedFile = { file: string; reason: string };

export type SourceReport = {
  name: string;
  type: TestResultSourceConfig["type"];
  /** Run ids copied in by this fetch. */
  imported: string[];
  /** Runs the source offered that had already been imported. */
  alreadyPresent: number;
  /** Files the source offered that are not valid test run files. */
  skipped: SkippedFile[];
  /** Why the source could not be read, or null when it was. */
  error: string | null;
  /** Anything else worth telling the user, such as there being no runs for the commit. */
  note: string | null;
};

export type FetchTestResultsOptions = {
  repositoryRoot: string;
  testEventsDir: string;
  config: ProductFactoryConfig;
  env?: NodeJS.ProcessEnv;
  /** Used for GitHub requests; replaceable in tests. */
  fetch?: typeof fetch;
  /** The commit to fetch results for. Defaults to the checked-out commit. */
  commit?: string | null;
};

/**
 * Copies test runs from every configured source into
 * <testEventsDir>/imported/<source name>/<run id>.jsonl, leaving each run's
 * content unchanged. A source that fails is reported and the others still
 * run. Runs already imported are not copied again.
 */
export async function fetchTestResults(options: FetchTestResultsOptions): Promise<SourceReport[]> {
  const reports: SourceReport[] = [];
  for (const source of options.config.testResults.sources) {
    const report: SourceReport = { name: source.name, type: source.type, imported: [], alreadyPresent: 0, skipped: [], error: null, note: null };
    reports.push(report);
    try {
      const offered = source.type === "folder" ? await folderFiles(source, options.repositoryRoot) : await gitHubActionsFiles(source, options);
      report.note = offered.note;
      await importFiles(offered.files, path.join(options.testEventsDir, IMPORTED_FOLDER, source.name), report);
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
    }
  }
  return reports;
}

async function importFiles(files: CandidateFile[], destination: string, report: SourceReport): Promise<void> {
  for (const file of files) {
    const checked = checkRunFile(file.content);
    if ("problem" in checked) {
      report.skipped.push({ file: file.name, reason: checked.problem });
      continue;
    }
    const target = path.join(destination, `${checked.runId}.jsonl`);
    if (existsSync(target)) {
      report.alreadyPresent += 1;
      continue;
    }
    await mkdir(destination, { recursive: true });
    await writeFile(target, file.content, { encoding: "utf8", flag: "wx" });
    report.imported.push(checked.runId);
  }
}

/** A run file is importable when every line is a valid event of one run that starts with run_started. */
function checkRunFile(content: string): { runId: string } | { problem: string } {
  const lines = content.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length === 0) {
    return { problem: "the file is empty" };
  }
  const events: TestResultEvent[] = [];
  for (const [index, line] of lines.entries()) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return { problem: `line ${index + 1} is not valid JSON` };
    }
    const issues = validateTestResultEvent(value);
    if (issues.length > 0) {
      return { problem: `line ${index + 1} is not a valid test result event: ${issues.join("; ")}` };
    }
    events.push(value as TestResultEvent);
  }
  if (events[0].type !== "run_started") {
    return { problem: "the first line is not a run_started event" };
  }
  if (events.some((event) => event.run_id !== events[0].run_id)) {
    return { problem: "the file contains events from more than one run" };
  }
  return { runId: events[0].run_id };
}

type Offered = { files: CandidateFile[]; note: string | null };

async function folderFiles(source: FolderSourceConfig, repositoryRoot: string): Promise<Offered> {
  const folder = path.resolve(repositoryRoot, source.path);
  const info = await stat(folder).catch(() => null);
  if (!info?.isDirectory()) {
    throw new Error(`The folder ${folder} does not exist.`);
  }
  const names = (await readdir(folder)).filter((name) => name.endsWith(".jsonl")).sort();
  const files = await Promise.all(names.map(async (name) => ({ name: path.join(folder, name), content: await readFile(path.join(folder, name), "utf8") })));
  return { files, note: files.length === 0 ? `The folder ${folder} contains no test run files.` : null };
}

type WorkflowRun = { id: number; head_sha: string };
type Artifact = { id: number; name: string; expired: boolean; archive_download_url: string };

async function gitHubActionsFiles(source: GitHubActionsSourceConfig, options: FetchTestResultsOptions): Promise<Offered> {
  const token = (options.env ?? process.env)[source.tokenVariable];
  if (!token) {
    throw new Error(
      `The environment variable ${source.tokenVariable} is not set. Set it to a GitHub token that can read Actions artifacts in ${source.repository}.`,
    );
  }
  const commit = options.commit === undefined ? currentCommit(options.repositoryRoot) : options.commit;
  if (!commit) {
    throw new Error(`Cannot tell the current commit of ${options.repositoryRoot}, so there are no runs to look for.`);
  }

  const api = (source.apiUrl ?? "https://api.github.com").replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  // Every request, including artifact downloads, asks for GitHub's own media type: GitHub refuses
  // application/zip with 415 and instead answers an archive request with a redirect to the zip.
  const request = async (url: string): Promise<Response> => {
    const response = await doFetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "product-factory" },
      redirect: "follow",
    });
    if (!response.ok) {
      // The URL never contains the token; it travels only in the Authorization header.
      throw new Error(`GitHub answered ${response.status} ${response.statusText} to ${url}.`);
    }
    return response;
  };

  const runsUrl = `${api}/repos/${source.repository}/actions/workflows/${encodeURIComponent(source.workflow)}/runs?head_sha=${commit}&per_page=100`;
  const runs = ((await (await request(runsUrl)).json()) as { workflow_runs?: WorkflowRun[] }).workflow_runs ?? [];
  if (runs.length === 0) {
    return { files: [], note: `No runs of ${source.workflow} were found for the current commit ${commit.slice(0, 7)}.` };
  }

  const files: CandidateFile[] = [];
  let artifactCount = 0;
  for (const run of runs) {
    const artifactsUrl = `${api}/repos/${source.repository}/actions/runs/${run.id}/artifacts?per_page=100`;
    const artifacts = ((await (await request(artifactsUrl)).json()) as { artifacts?: Artifact[] }).artifacts ?? [];
    for (const artifact of artifacts.filter((candidate) => !candidate.expired && matchesArtifact(candidate.name, source.artifact))) {
      artifactCount += 1;
      const archive = Buffer.from(await (await request(artifact.archive_download_url)).arrayBuffer());
      for (const entry of readZipEntries(archive)) {
        if (entry.name.endsWith(".jsonl")) {
          files.push({ name: `${artifact.name}/${entry.name}`, content: entry.data.toString("utf8") });
        }
      }
    }
  }
  const note = artifactCount === 0
    ? `${runs.length} run(s) of ${source.workflow} for commit ${commit.slice(0, 7)} have no artifact named ${source.artifact}.`
    : null;
  return { files, note };
}

/** The configured name, or the name followed by a hyphen and more, as a platform matrix produces. */
function matchesArtifact(name: string, configured: string): boolean {
  return name === configured || name.startsWith(`${configured}-`);
}

function currentCommit(repositoryRoot: string): string | null {
  try {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return /^[0-9a-f]{40}$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}
