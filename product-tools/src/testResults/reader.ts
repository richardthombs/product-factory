// SPDX-License-Identifier: GPL-3.0-or-later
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

/** What was read from one run file: each line's event, or the problem with it. */
type ParsedRunFile = {
  modifiedAt: Date;
  lines: Array<{ line: number; event: TestResultEvent } | { line: number; problem: string }>;
};

/**
 * What was read from each run file, kept between reads so that files whose
 * size and timestamps have not changed are not read and parsed again.
 */
export type TestEventFileCache = Map<string, { signature: string; parsed: ParsedRunFile }>;

export function createTestEventFileCache(): TestEventFileCache {
  return new Map();
}

export type ReadTestEventsOptions = {
  /** Reuse what was read from unchanged run files on an earlier read with the same cache. */
  cache?: TestEventFileCache;
  /** Called with the path of every run file actually read, for example to show that unchanged files are not. */
  onFileRead?: (file: string) => void;
};

/**
 * Reads every .jsonl file in a test-events folder, and in each of its
 * imported/<source name>/ folders. Never throws for bad content: bad lines are
 * reported as problems.
 */
export async function readTestEvents(eventsDir: string, options: ReadTestEventsOptions = {}): Promise<TestEventsRead> {
  let files: Array<{ file: string; importedFrom: string | null }>;
  try {
    files = await listRunFiles(eventsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { events: [], problems: [], runs: new Map(), folderExists: false };
    }
    throw error;
  }

  const { cache, onFileRead } = options;
  // Files are read in parallel; the results are used in file order.
  const parsedFiles = await Promise.all(
    files.map(async ({ file }) => {
      const info = await stat(file);
      const signature = `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
      const cached = cache?.get(file);
      if (cached && cached.signature === signature) {
        return cached.parsed;
      }
      onFileRead?.(file);
      const parsed = parseRunFile(await readFile(file, "utf8"), info.mtime);
      cache?.set(file, { signature, parsed });
      return parsed;
    }),
  );
  if (cache) {
    const present = new Set(files.map(({ file }) => file));
    for (const file of [...cache.keys()].filter((key) => !present.has(key))) {
      cache.delete(file);
    }
  }

  const events: LoadedTestResultEvent[] = [];
  const problems: TestEventProblem[] = [];
  const runs = new Map<string, TestRunFile>();
  const seen = new Set<string>();

  files.forEach(({ file, importedFrom }, fileIndex) => {
    const { modifiedAt, lines } = parsedFiles[fileIndex];
    for (const entry of lines) {
      if ("problem" in entry) {
        problems.push({ file, line: entry.line, message: entry.problem });
        continue;
      }
      const { event, line } = entry;
      const key = `${event.run_id}#${event.sequence}`;
      if (seen.has(key)) {
        // The same event can appear twice, for example in a compacted file and its original.
        continue;
      }
      seen.add(key);
      events.push({ file, line, event });

      const known = runs.get(event.run_id);
      if (!known || modifiedAt > known.modifiedAt) {
        runs.set(event.run_id, { runId: event.run_id, file, modifiedAt, importedFrom });
      }
    }
  });

  events.sort((a, b) => compareTestResultEvents(a.event, b.event));
  return { events, problems, runs, folderExists: true };
}

function parseRunFile(content: string, modifiedAt: Date): ParsedRunFile {
  const rawLines = content.split("\n");
  const lines: ParsedRunFile["lines"] = [];
  rawLines.forEach((rawLine, index) => {
    const text = rawLine.trim();
    if (text.length === 0) {
      return;
    }
    const line = index + 1;

    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      const lastLine = index === rawLines.length - 1;
      lines.push({ line, problem: lastLine ? "Incomplete last line, probably cut short when the run stopped" : "Not valid JSON" });
      return;
    }

    const issues = validateTestResultEvent(value);
    if (issues.length > 0) {
      lines.push({ line, problem: issues.join("; ") });
      return;
    }
    lines.push({ line, event: value as TestResultEvent });
  });
  return { modifiedAt, lines };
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
