// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { productChanges, type ProductChanges } from "./branchDelta.js";
import { eventsRootInRepository, gitPathOfEvent, gitRunner, listEventFiles } from "./gitEvents.js";
import type { ProductModelState } from "../projection/types.js";
import type { LoadedEvent } from "../validation/types.js";

/** The branches a branch is compared with, in order of preference: the remote's main when it exists, the local one otherwise. */
export const BASE_BRANCH_CANDIDATES = ["origin/main", "main"];

/** The net product change on the current branch since it left its base branch. */
export type MergeBaseDelta =
  | ({
      status: "ok";
      /** The branch compared with, such as origin/main. */
      baseBranch: string;
      /** The commit where the current branch left it. */
      mergeBase: string;
    } & ProductChanges)
  /** None of the base branches looked for exists. */
  | { status: "no_base"; lookedFor: string[] }
  /** The delta could not be worked out, for example outside a Git repository or with no history in common. */
  | { status: "unavailable"; message: string };

/**
 * What earlier deltas found that cannot change: the merge-base of two commits,
 * and the event files at a commit. Keeping one between deltas leaves one Git
 * step for each new delta while neither the branch nor its base moves.
 */
export type MergeBaseDeltaCache = {
  mergeBases: Map<string, string | null>;
  eventFiles: Map<string, Set<string>>;
};

export function createMergeBaseDeltaCache(): MergeBaseDeltaCache {
  return { mergeBases: new Map(), eventFiles: new Map() };
}

export type MergeBaseDeltaOptions = {
  /** The branches to compare with, in order of preference. Defaults to origin/main, then main. */
  candidates?: string[];
  /** The state replayed from `events`, when it already has been. */
  state?: ProductModelState;
  cache?: MergeBaseDeltaCache;
  /** Where to run Git: any folder in the repository. Defaults to the events folder. */
  cwd?: string;
  /** Called with the arguments of every Git command run, for example to count them. */
  onGitCommand?: (args: string[]) => void;
};

/** Entries kept in each part of a cache; a review server sees few branches and base commits. */
const CACHE_LIMIT = 50;

/**
 * Works out what the current branch changed since it left its base branch.
 *
 * The events at the merge-base are the working folder's events whose files
 * were listed at the merge-base; every other event in the working folder is a
 * branch change, whatever its recorded time. The base branch's own later events
 * are not read: the delta is what this branch adds, not what the base has
 * gained since. At most three Git steps are run, however many events there are,
 * and only one when the cache already knows the merge-base.
 */
export async function mergeBaseDelta(events: LoadedEvent[], eventsRoot: string, options: MergeBaseDeltaOptions = {}): Promise<MergeBaseDelta> {
  const candidates = options.candidates ?? BASE_BRANCH_CANDIDATES;
  const cache = options.cache ?? createMergeBaseDeltaCache();
  const git = gitRunner(path.resolve(options.cwd ?? eventsRoot), options.onGitCommand);
  try {
    const refs = candidates.map((branch) => (branch.includes("/") ? `refs/remotes/${branch}` : `refs/heads/${branch}`));
    // Both are waited for even when one fails, so no Git process is left running in the events folder.
    const settled = await Promise.allSettled([
      git(["rev-parse", "--show-toplevel", "HEAD"]),
      git(["for-each-ref", "--format=%(refname) %(objectname)", ...refs]),
    ]);
    const failed = settled.find((result) => result.status === "rejected");
    if (failed) {
      throw failed.reason;
    }
    const [where, found] = settled.map((result) => (result as PromiseFulfilledResult<{ stdout: string }>).value);
    const [repoRoot, head] = where.stdout.trim().split(/\r?\n/);
    const commits = new Map(found.stdout.split(/\r?\n/).filter(Boolean).map((line) => line.split(" ") as [string, string]));
    const index = refs.findIndex((ref) => commits.has(ref));
    if (index === -1) {
      return { status: "no_base", lookedFor: candidates };
    }
    const baseBranch = candidates[index];
    const baseCommit = commits.get(refs[index])!;

    const mergeBaseKey = `${head} ${baseCommit}`;
    let mergeBase = cache.mergeBases.get(mergeBaseKey);
    if (mergeBase === undefined) {
      mergeBase = await git(["merge-base", baseCommit, head]).then(({ stdout }) => stdout.trim() || null, () => null);
      remember(cache.mergeBases, mergeBaseKey, mergeBase);
    }
    if (mergeBase === null) {
      return { status: "unavailable", message: `This branch has no history in common with ${baseBranch}.` };
    }

    const eventsRootRelative = eventsRootInRepository(path.resolve(repoRoot), eventsRoot);
    const filesKey = `${mergeBase}:${eventsRootRelative}`;
    let atMergeBase = cache.eventFiles.get(filesKey);
    if (!atMergeBase) {
      atMergeBase = new Set(await listEventFiles(mergeBase, eventsRootRelative, git));
      remember(cache.eventFiles, filesKey, atMergeBase);
    }
    const baseEvents = events.filter((loaded) => atMergeBase.has(gitPathOfEvent(eventsRoot, eventsRootRelative, loaded.path)));
    return { status: "ok", baseBranch, mergeBase, ...productChanges(baseEvents, events, options.state) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not a git repository/i.test(message)) {
      return { status: "unavailable", message: "The product events are not in a Git repository, so there is no branch to compare." };
    }
    if (/ambiguous argument 'HEAD'|unknown revision/i.test(message)) {
      return { status: "unavailable", message: "This branch has no commits yet." };
    }
    return { status: "unavailable", message };
  }
}

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.size >= CACHE_LIMIT) {
    map.delete(map.keys().next().value!);
  }
  map.set(key, value);
}
