// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { ZodError } from "zod";
import { parseProductEvent } from "../schemas/events.js";
import type { LoadedEvent, ValidationError } from "../validation/types.js";

const execFileAsync = promisify(execFile);

export type LoadGitBranchEventsOptions = {
  /** Called with the arguments of every Git command run, for example to count them. */
  onGitCommand?: (args: string[]) => void;
};

/**
 * Loads the events on a base branch.
 *
 * Accepted events are never changed or removed, so every event file that existed when the current
 * branch left the base branch is already in the working tree, unchanged. Those are read from disk.
 * Only the event files the base branch gained or changed since then are read from Git, all through
 * one `git cat-file --batch`, so the number of Git commands does not grow with the number of events.
 * An accepted event file that the current branch or working tree has changed or removed is an error.
 */
export async function loadGitBranchEvents(
  baseBranch: string,
  eventsRoot: string,
  cwd: string,
  options: LoadGitBranchEventsOptions = {},
): Promise<LoadedEvent[]> {
  const git = (args: string[]) => execGit(args, cwd, options.onGitCommand);
  const repoRoot = path.resolve((await git(["rev-parse", "--show-toplevel"])).stdout.trim());
  // Compare real locations: the same folder can be spelled differently, for example through
  // a symbolic link (macOS's /var is /private/var) or a Windows short name (RUNNER~1).
  const eventsRootRelative = normalizeGitPath(path.relative(realPath(repoRoot), realPath(eventsRoot)));
  if (eventsRootRelative.startsWith("..")) {
    throw new Error(`Events root '${eventsRoot}' must be inside the Git repository '${repoRoot}'`);
  }

  const sources = await planBaseEventSources(baseBranch, eventsRootRelative, git);
  const fromGit = await readGitObjects(sources.fromGit.map((filePath) => `${baseBranch}:${filePath}`), repoRoot, options.onGitCommand);
  const contents = new Map<string, string>(sources.fromGit.map((filePath, index) => [filePath, fromGit[index]]));
  for (const filePath of sources.fromDisk) {
    contents.set(filePath, await readFile(path.join(repoRoot, filePath), "utf8"));
  }

  const loaded: LoadedEvent[] = [];
  const errors: ValidationError[] = [];
  for (const filePath of [...contents.keys()].sort()) {
    const absolutePath = path.resolve(repoRoot, filePath);
    try {
      loaded.push({ path: absolutePath, event: parseProductEvent(YAML.parse(contents.get(filePath)!)) });
    } catch (error) {
      if (error instanceof ZodError) {
        errors.push(...error.issues.map((issue) => ({ path: absolutePath, message: `${issue.path.join(".") || "root"}: ${issue.message}` })));
        continue;
      }
      errors.push({ path: absolutePath, message: error instanceof Error ? error.message : String(error) });
    }
  }

  if (errors.length > 0) {
    const details = errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
    throw new Error(`Could not load valid events from branch '${baseBranch}':\n${details}`);
  }

  return loaded;
}

export type GitRunner = (args: string[]) => Promise<{ stdout: string; stderr: string }>;

/** Which of the base branch's event files can be read from the working tree, and which must come from Git. */
async function planBaseEventSources(baseBranch: string, eventsRootRelative: string, git: GitRunner): Promise<{ fromDisk: string[]; fromGit: string[] }> {
  const mergeBase = await findMergeBase(baseBranch, git);
  if (mergeBase === null) {
    // Unrelated histories share no accepted events, so everything comes from the base branch.
    return { fromDisk: [], fromGit: await listEventFiles(baseBranch, eventsRootRelative, git) };
  }

  const accepted = await listEventFiles(mergeBase, eventsRootRelative, git);
  const acceptedSet = new Set(accepted);

  // Accepted history must be unchanged here: compare the working tree, including uncommitted changes, with where the branch began.
  const rewritten = (await diffEventFiles([mergeBase], eventsRootRelative, git)).filter(
    ({ status, filePath }) => acceptedSet.has(filePath) && status !== "A",
  );
  if (rewritten.length > 0) {
    const details = rewritten.map(({ status, filePath }) => `- ${filePath} (${status === "D" ? "removed" : "changed"})`).join("\n");
    throw new Error(
      `Accepted events must not be changed. These event files existed when this branch left '${baseBranch}' and have since been changed or removed:\n${details}`,
    );
  }

  // What the base branch gained, changed or removed since the current branch left it.
  const baseChanges = await diffEventFiles([mergeBase, baseBranch], eventsRootRelative, git);
  const removedOnBase = new Set(baseChanges.filter(({ status }) => status === "D").map(({ filePath }) => filePath));
  const fromGit = baseChanges.filter(({ status }) => status !== "D").map(({ filePath }) => filePath);
  const fromGitSet = new Set(fromGit);
  const fromDisk = accepted.filter((filePath) => !removedOnBase.has(filePath) && !fromGitSet.has(filePath));
  return { fromDisk, fromGit: fromGit.sort() };
}

async function findMergeBase(baseBranch: string, git: GitRunner): Promise<string | null> {
  // Resolve the base first, so that a missing branch is reported as such rather than as unrelated history.
  await git(["rev-parse", "--verify", "--quiet", `${baseBranch}^{commit}`]).catch(() => {
    throw new Error(`Base branch '${baseBranch}' could not be resolved`);
  });
  try {
    return (await git(["merge-base", baseBranch, "HEAD"])).stdout.trim() || null;
  } catch {
    return null;
  }
}

/** The event files at a revision, as paths from the repository root. */
export async function listEventFiles(revision: string, eventsRootRelative: string, git: GitRunner): Promise<string[]> {
  // --full-tree: the path is from the repository root, whichever folder Git runs in.
  const { stdout } = await git(["ls-tree", "-r", "-z", "--full-tree", "--name-only", revision, "--", eventsRootRelative]);
  return stdout.split("\0").filter(isEventFile).sort();
}

/** Event files that differ between a commit and the working tree (one revision) or another commit (two). */
async function diffEventFiles(revisions: string[], eventsRootRelative: string, git: GitRunner): Promise<{ status: string; filePath: string }[]> {
  const { stdout } = await git(["diff", "--name-status", "--no-renames", "-z", ...revisions, "--", eventsRootRelative]);
  const fields = stdout.split("\0").filter((field) => field.length > 0);
  const changes: { status: string; filePath: string }[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    if (isEventFile(fields[index + 1])) {
      changes.push({ status: fields[index].charAt(0), filePath: fields[index + 1] });
    }
  }
  return changes;
}

/** Reads many objects, such as `main:path/to/file`, through one `git cat-file --batch`. */
async function readGitObjects(objectNames: string[], cwd: string, onGitCommand?: (args: string[]) => void): Promise<string[]> {
  if (objectNames.length === 0) {
    return [];
  }
  const args = ["cat-file", "--batch"];
  onGitCommand?.(args);
  const output = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn("git", args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`git cat-file --batch failed: ${stderr.trim()}`))));
    child.stdin.end(objectNames.map((name) => `${name}\n`).join(""));
  });

  const contents: string[] = [];
  let offset = 0;
  for (const name of objectNames) {
    const headerEnd = output.indexOf(0x0a, offset);
    const header = output.subarray(offset, headerEnd).toString("utf8");
    const match = /^\S+ blob (\d+)$/.exec(header);
    if (!match) {
      throw new Error(`Could not read '${name}' from Git: ${header}`);
    }
    const size = Number(match[1]);
    contents.push(output.subarray(headerEnd + 1, headerEnd + 1 + size).toString("utf8"));
    offset = headerEnd + 1 + size + 1;
  }
  return contents;
}

function isEventFile(filePath: string): boolean {
  return filePath.endsWith(".yaml") || filePath.endsWith(".yml");
}

/**
 * The events as they were when the current branch left a base branch: those
 * among the working tree's events whose files existed at the merge-base.
 * Accepted events never change, so no event needs reading from Git; only the
 * merge-base and its list of event files do.
 */
export async function loadMergeBaseEvents(
  baseBranch: string,
  eventsRoot: string,
  cwd: string,
  workingTreeEvents: LoadedEvent[],
): Promise<{ commit: string; events: LoadedEvent[] }> {
  const git = (args: string[]) => execGit(args, cwd);
  const repoRoot = path.resolve((await git(["rev-parse", "--show-toplevel"])).stdout.trim());
  const eventsRootRelative = normalizeGitPath(path.relative(realPath(repoRoot), realPath(eventsRoot)));
  if (eventsRootRelative.startsWith("..")) {
    throw new Error(`Events root '${eventsRoot}' must be inside the Git repository '${repoRoot}'`);
  }
  const commit = await findMergeBase(baseBranch, git);
  if (commit === null) {
    throw new Error(`The current branch has no history in common with '${baseBranch}'`);
  }
  const atMergeBase = new Set(await listEventFiles(commit, eventsRootRelative, git));
  const resolvedRoot = path.resolve(eventsRoot);
  const events = workingTreeEvents.filter((loaded) =>
    atMergeBase.has(path.posix.join(eventsRootRelative, normalizeGitPath(path.relative(resolvedRoot, loaded.path)))));
  return { commit, events };
}

/** Runs Git commands in a folder, reporting each to `onGitCommand`. */
export function gitRunner(cwd: string, onGitCommand?: (args: string[]) => void): GitRunner {
  return (args) => execGit(args, cwd, onGitCommand);
}

/** The events folder as a path from the repository root, comparing real locations. Throws when it is outside the repository. */
export function eventsRootInRepository(repoRoot: string, eventsRoot: string): string {
  const relative = normalizeGitPath(path.relative(realPath(repoRoot), realPath(eventsRoot)));
  if (relative.startsWith("..")) {
    throw new Error(`Events root '${eventsRoot}' must be inside the Git repository '${repoRoot}'`);
  }
  return relative;
}

/**
 * The events at a later commit of the base branch, worked out from the events at the merge-base,
 * already loaded, and what the base branch changed since: one `git diff` and one `git cat-file --batch`
 * for the event files it added or changed, however many there are. A file is placed where it would
 * be in the working folder, as `loadGitBranchEvents` places it.
 */
export async function loadEventsSinceMergeBase(options: {
  atMergeBase: LoadedEvent[];
  mergeBase: string;
  baseCommit: string;
  eventsRoot: string;
  eventsRootRelative: string;
  repoRoot: string;
  onGitCommand?: (args: string[]) => void;
}): Promise<LoadedEvent[]> {
  const { eventsRoot, eventsRootRelative, repoRoot, baseCommit } = options;
  const changes = await diffEventFiles([options.mergeBase, baseCommit], eventsRootRelative, gitRunner(repoRoot, options.onGitCommand));
  const changed = new Set(changes.map(({ filePath }) => filePath));
  const kept = options.atMergeBase.filter((loaded) => !changed.has(gitPathOfEvent(eventsRoot, eventsRootRelative, loaded.path)));
  const fromGit = changes.filter(({ status }) => status !== "D").map(({ filePath }) => filePath).sort();
  const contents = await readGitObjects(fromGit.map((filePath) => `${baseCommit}:${filePath}`), repoRoot, options.onGitCommand);
  const gained = fromGit.map((filePath, index) => {
    const absolutePath = path.resolve(repoRoot, filePath);
    try {
      return { path: absolutePath, event: parseProductEvent(YAML.parse(contents[index])) };
    } catch (error) {
      const message = error instanceof ZodError ? error.issues.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`).join("; ") : error instanceof Error ? error.message : String(error);
      throw new Error(`Could not load a valid event from ${baseCommit}:${filePath}: ${message}`);
    }
  });
  return [...kept, ...gained];
}

/** A path from the events folder as Git names it from the repository root. */
export function gitPathOfEvent(eventsRoot: string, eventsRootRelative: string, eventPath: string): string {
  return path.posix.join(eventsRootRelative, normalizeGitPath(path.relative(path.resolve(eventsRoot), eventPath)));
}

export async function getCurrentBranchName(cwd: string): Promise<string> {
  const { stdout } = await execGit(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
  return stdout.trim();
}

export async function resolveGitRevision(ref: string, cwd: string): Promise<string> {
  const { stdout } = await execGit(["rev-parse", ref], cwd);
  return stdout.trim();
}

async function execGit(
  args: string[],
  cwd: string,
  onGitCommand?: (args: string[]) => void,
): Promise<{ stdout: string; stderr: string }> {
  onGitCommand?.(args);
  try {
    return await execFileAsync("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`git ${args.join(" ")} failed: ${message}`);
  }
}

/** The folder's real location, with links and short names resolved, or the path as given if it does not exist. */
function realPath(value: string): string {
  try {
    return realpathSync.native(path.resolve(value));
  } catch {
    return path.resolve(value);
  }
}

function normalizeGitPath(value: string): string {
  return value.replaceAll("\\", "/");
}
