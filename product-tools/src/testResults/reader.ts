import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { compareTestResultEvents, validateTestResultEvent, type TestResultEvent } from "./events.js";

export type LoadedTestResultEvent = {
  file: string;
  line: number;
  event: TestResultEvent;
};

export type TestEventProblem = {
  file: string;
  line: number;
  message: string;
};

export type TestRunFile = {
  runId: string;
  file: string;
  modifiedAt: Date;
  /** The configured source the run was imported from, or null for a run recorded in this folder. */
  importedFrom: string | null;
};

/** Runs copied in by fetch-test-results are kept in imported/<source name>/, unchanged. */
export const IMPORTED_FOLDER = "imported";

export type TestEventsRead = {
  /** Valid events in order, each event counted once. */
  events: LoadedTestResultEvent[];
  /** Lines that could not be used, such as a line cut short when a run stopped. */
  problems: TestEventProblem[];
  /** Every run file found, by run id. */
  runs: Map<string, TestRunFile>;
  /** False when the folder does not exist. */
  folderExists: boolean;
};

/**
 * Reads every .jsonl file in a test-events folder, and in each of its
 * imported/<source name>/ folders. Never throws for bad content: bad lines are
 * reported as problems.
 */
export async function readTestEvents(eventsDir: string): Promise<TestEventsRead> {
  let files: Array<{ file: string; importedFrom: string | null }>;
  try {
    files = await listRunFiles(eventsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { events: [], problems: [], runs: new Map(), folderExists: false };
    }
    throw error;
  }

  const events: LoadedTestResultEvent[] = [];
  const problems: TestEventProblem[] = [];
  const runs = new Map<string, TestRunFile>();
  const seen = new Set<string>();

  for (const { file, importedFrom } of files) {
    const [content, info] = await Promise.all([readFile(file, "utf8"), stat(file)]);
    const lines = content.split("\n");

    lines.forEach((rawLine, index) => {
      const text = rawLine.trim();
      if (text.length === 0) {
        return;
      }
      const line = index + 1;

      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        const lastLine = index === lines.length - 1;
        problems.push({ file, line, message: lastLine ? "Incomplete last line, probably cut short when the run stopped" : "Not valid JSON" });
        return;
      }

      const issues = validateTestResultEvent(value);
      if (issues.length > 0) {
        problems.push({ file, line, message: issues.join("; ") });
        return;
      }

      const event = value as TestResultEvent;
      const key = `${event.run_id}#${event.sequence}`;
      if (seen.has(key)) {
        // The same event can appear twice, for example in a compacted file and its original.
        return;
      }
      seen.add(key);
      events.push({ file, line, event });

      const known = runs.get(event.run_id);
      if (!known || info.mtime > known.modifiedAt) {
        runs.set(event.run_id, { runId: event.run_id, file, modifiedAt: info.mtime, importedFrom });
      }
    });
  }

  events.sort((a, b) => compareTestResultEvents(a.event, b.event));
  return { events, problems, runs, folderExists: true };
}

async function listRunFiles(eventsDir: string): Promise<Array<{ file: string; importedFrom: string | null }>> {
  const local = (await readdir(eventsDir))
    .filter((name) => name.endsWith(".jsonl"))
    .sort()
    .map((name) => ({ file: path.join(eventsDir, name), importedFrom: null }));

  const importedRoot = path.join(eventsDir, IMPORTED_FOLDER);
  let sources: string[] = [];
  try {
    sources = (await readdir(importedRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  const imported = [];
  for (const source of sources) {
    const names = (await readdir(path.join(importedRoot, source))).filter((name) => name.endsWith(".jsonl")).sort();
    imported.push(...names.map((name) => ({ file: path.join(importedRoot, source, name), importedFrom: source })));
  }
  return [...local, ...imported];
}
