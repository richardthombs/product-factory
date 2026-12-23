// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { productChanges, type ProductChanges } from "./branchDelta.js";
import { eventsRootInRepository, gitPathOfEvent, gitRunner, listEventFiles, loadEventsSinceMergeBase } from "./gitEvents.js";
import { reconcileLoadedEvents, type LoadedReconciliation } from "../reconciliation/reconcileEvents.js";
import { validateLoadedEvents } from "../validation/validateEvents.js";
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
      /** Whether the branch's events apply on top of the base branch as it is now. */
      reconciliation: MergeBaseReconciliation;
    } & ProductChanges)
  /** None of the base branches looked for exists. */
  | { status: "no_base"; lookedFor: string[] }
  /** The delta could not be worked out, for example outside a Git repository or with no history in common. */
  | { status: "unavailable"; message: string };

/** Whether a branch's events apply on top of its base branch's latest commit. */
export type MergeBaseReconciliation =
  | {
      status: "checked";
      /** The base branch's commit the events were checked against. */
      baseCommit: string;
      result: LoadedReconciliation;
      /** The base branch's events each conflict names, by id. */
      baseEvents: Record<string, { type: string; occurredAt: string }>;
    }
  | { status: "unavailable"; message: string };

/**
 * What earlier deltas found that cannot change: the merge-base of two commits,
 * and the event files at a commit. Keeping one between deltas leaves one Git
 * step for each new delta while neither the branch nor its base moves.
 */
export type MergeBaseDeltaCache = {
  mergeBases: Map<string, string | null>;
  eventFiles: Map<string, Set<string>>;
  /** The base branch's events at a commit, as checked against the merge-base. */
  baseEvents: Map<string, LoadedEvent[]>;
};

export function createMergeBaseDeltaCache(): MergeBaseDeltaCache {
  return { mergeBases: new Map(), eventFiles: new Map(), baseEvents: new Map() };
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
    const reconciliation = await reconcileWithBase(events, baseEvents, eventsRoot, eventsRootRelative, path.resolve(repoRoot), baseBranch, baseCommit, mergeBase, cache, options);
    return { status: "ok", baseBranch, mergeBase, reconciliation, ...productChanges(baseEvents, events, options.state) };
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

/**
 * Checks the branch's events against the base branch's latest commit, as
 * reconcile-events does. The base branch's events are read from Git only when
 * that commit or the merge-base has moved since the last check, and not at all
 * when the base branch has not moved on since the merge-base, as just after a
 * rebase: then they are the events at the merge-base, already in hand.
 */
async function reconcileWithBase(
  events: LoadedEvent[],
  atMergeBase: LoadedEvent[],
  eventsRoot: string,
  eventsRootRelative: string,
  repoRoot: string,
  baseBranch: string,
  baseCommit: string,
  mergeBase: string,
  cache: MergeBaseDeltaCache,
  options: MergeBaseDeltaOptions,
): Promise<MergeBaseReconciliation> {
  try {
    const key = `${baseCommit} ${mergeBase}`;
    let baseEvents = baseCommit === mergeBase ? atMergeBase : cache.baseEvents.get(key);
    if (!baseEvents) {
      const loaded = await loadEventsSinceMergeBase({ atMergeBase, mergeBase, baseCommit, eventsRoot, eventsRootRelative, repoRoot, onGitCommand: options.onGitCommand });
      const validation = loaded.length === 0 ? { events: [] as LoadedEvent[], errors: [] } : await validateLoadedEvents(loaded, `${baseBranch}:${eventsRoot}`);
      if (validation.errors.length > 0) {
        return { status: "unavailable", message: `${baseBranch} has invalid product events: ${validation.errors[0].message}` };
      }
      baseEvents = validation.events;
      remember(cache.baseEvents, key, baseEvents);
    }
    const result = reconcileLoadedEvents(baseEvents, events, repoRoot);
    const named = new Set(result.conflicts.flatMap((conflict) => ("base_event_ids" in conflict ? conflict.base_event_ids : [])));
    const baseEventsById: Record<string, { type: string; occurredAt: string }> = {};
    for (const { event } of baseEvents) {
      if (named.has(event.id)) baseEventsById[event.id] = { type: event.type, occurredAt: event.occurred_at };
    }
    return { status: "checked", baseCommit, result, baseEvents: baseEventsById };
  } catch (error) {
    return { status: "unavailable", message: error instanceof Error ? error.message : String(error) };
  }
}

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.size >= CACHE_LIMIT) {
    map.delete(map.keys().next().value!);
  }
  map.set(key, value);
}
