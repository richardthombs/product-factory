// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** The Git questions the test results projection and review UI need answered. */
export interface GitFacts {
  /** Full SHA of HEAD, or null outside a Git checkout. */
  headCommit(): string | null;
  /** Whether a file, given relative to the repository root, existed at a commit; null when the commit is unknown. */
  hasFileAtCommit(commit: string, filePath: string): boolean | null;
  /** How many commits `to` is ahead of `from`, or null when `from` is not an ancestor of `to` or is unknown. */
  commitsBetween(from: string, to: string): number | null;
}

/** GitFacts that also know the checked-out branch. */
export interface LoadedGitFacts extends GitFacts {
  /** The checked-out branch, HEAD when detached, or null outside a Git checkout. */
  branch(): string | null;
}

export type GitFactsOptions = {
  /** Called with the arguments of every Git command run, for example to count them. */
  onGitCommand?: (args: string[]) => void;
};

/**
 * History and file additions read by loadGitFacts, kept between calls. They
 * depend only on HEAD and on the commits asked about, so they are read again
 * only when those change.
 */
export type GitFactsCache = {
  key?: string;
  parents?: Map<string, string[]>;
  addedBy?: Map<string, string[]>;
};

export function createGitFactsCache(): GitFactsCache {
  return {};
}

/** GitFacts backed by the git command line, asking each question when it is first needed, with every answer cached. */
export function createGitFacts(repoRoot: string, options: GitFactsOptions = {}): GitFacts {
  const git = (...args: string[]): string | undefined => {
    options.onGitCommand?.(args);
    try {
      return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }).trim();
    } catch {
      return undefined;
    }
  };

  let head: string | null | undefined;
  const files = new Map<string, Set<string> | null>();
  const distances = new Map<string, number | null>();

  return {
    headCommit() {
      if (head === undefined) {
        const sha = git("rev-parse", "HEAD");
        head = sha && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
      }
      return head;
    },
    hasFileAtCommit(commit, filePath) {
      const folder = filePath.split("/")[0];
      const key = `${commit}:${folder}`;
      if (!files.has(key)) {
        const listing = git("ls-tree", "-r", "--name-only", commit, "--", folder);
        files.set(key, listing === undefined ? null : new Set(listing.split("\n").filter((line) => line.length > 0)));
      }
      const listed = files.get(key) ?? null;
      return listed === null ? null : listed.has(filePath);
    },
    commitsBetween(from, to) {
      const key = `${from}..${to}`;
      if (!distances.has(key)) {
        const isAncestor = git("merge-base", "--is-ancestor", from, to) !== undefined;
        const count = isAncestor ? git("rev-list", "--count", `${from}..${to}`) : undefined;
        distances.set(key, count === undefined ? null : Number(count));
      }
      return distances.get(key) ?? null;
    },
  };
}

export type GitQuestions = {
  /** Commits that will be asked about, such as the commits test runs recorded. */
  commits: Iterable<string>;
  /** Files, relative to the repository root, whose existence at each of those commits will be asked about. */
  paths: Iterable<string>;
};

/**
 * Answers the questions known in advance with a fixed number of Git commands,
 * however many commits and files they cover, run side by side without blocking:
 * one for the branch and HEAD, one for the history of HEAD and of the commits
 * that exist, and one listing the commits that added each file. Product
 * event files are never changed or removed, so a file exists at a commit exactly
 * when a commit that added it is in that commit's history. Any other question
 * is asked when it comes up.
 */
export async function loadGitFacts(
  repoRoot: string,
  questions: GitQuestions,
  options: GitFactsOptions & { cache?: GitFactsCache } = {},
): Promise<LoadedGitFacts> {
  const commits = [...new Set(questions.commits)].filter((commit) => /^[0-9a-f]{4,40}$/.test(commit));
  const paths = new Set(questions.paths);
  const git = async (args: string[], input?: string): Promise<string | undefined> => {
    options.onGitCommand?.(args);
    try {
      return input === undefined
        ? (await execFileAsync("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })).stdout
        : await gitWithInput(args, input, repoRoot);
    } catch {
      return undefined;
    }
  };

  // --abbrev-ref applies to the names after it: the first HEAD gives the commit, the second the branch.
  const [headSha, branchName] = (await git(["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]))?.trim().split(/\r?\n/) ?? [];
  const head = headSha && /^[0-9a-f]{40}$/.test(headSha) ? headSha : null;
  const branch = head ? branchName ?? null : null;

  // The parents of every commit in the history of HEAD and of the commits that exist, ignoring
  // those that do not; and the commits that added each file in the folders asked about.
  const folders = [...new Set([...paths].map((filePath) => filePath.split("/")[0]))].sort();
  const cache = options.cache ?? {};
  const key = JSON.stringify([head, [...commits].sort(), folders]);
  if (head && commits.length > 0 && (cache.key !== key || !cache.parents || !cache.addedBy)) {
    const [history, additions] = await Promise.all([
      git(["rev-list", "--parents", "--ignore-missing", "--stdin"], `${head}\n${commits.join("\n")}\n`),
      folders.length > 0 ? git(["log", "--diff-filter=A", "--name-only", "--format=commit %H", head, "--", ...folders]) : Promise.resolve(""),
    ]);
    cache.parents = new Map();
    for (const line of (history ?? "").split(/\r?\n/)) {
      const [commit, ...commitParents] = line.trim().split(" ");
      if (commit) {
        cache.parents.set(commit, commitParents);
      }
    }
    cache.addedBy = new Map();
    let current = "";
    for (const line of (additions ?? "").split(/\r?\n/)) {
      const filePath = line.trim();
      if (line.startsWith("commit ")) {
        current = line.slice("commit ".length).trim();
      } else if (filePath.length > 0) {
        cache.addedBy.set(filePath, [...(cache.addedBy.get(filePath) ?? []), current]);
      }
    }
    cache.key = history === undefined || additions === undefined ? undefined : key;
  }
  const parents = head && commits.length > 0 ? cache.parents ?? new Map<string, string[]>() : new Map<string, string[]>();
  const addedBy = head && commits.length > 0 ? cache.addedBy ?? new Map<string, string[]>() : new Map<string, string[]>();

  // A commit that does not exist, or is not reachable, is unknown.
  const fullIds = new Map<string, string | null>();
  if (head) {
    for (const commit of commits) {
      fullIds.set(commit, parents.has(commit) ? commit : ([...parents.keys()].find((id) => id.startsWith(commit)) ?? null));
    }
  }

  // Every commit in a commit's history, itself included.
  const histories = new Map<string, Set<string>>();
  const historyOf = (start: string): Set<string> => {
    const cached = histories.get(start);
    if (cached) {
      return cached;
    }
    const seen = new Set<string>([start]);
    const pending = [start];
    while (pending.length > 0) {
      for (const parent of parents.get(pending.pop()!) ?? []) {
        if (!seen.has(parent)) {
          seen.add(parent);
          pending.push(parent);
        }
      }
    }
    histories.set(start, seen);
    return seen;
  };

  let fallback: GitFacts | undefined;
  const ask = () => (fallback ??= createGitFacts(repoRoot, options));

  return {
    branch: () => branch,
    headCommit: () => head,
    hasFileAtCommit(commit, filePath) {
      if (!fullIds.has(commit) || !paths.has(filePath)) {
        return head ? ask().hasFileAtCommit(commit, filePath) : null;
      }
      const id = fullIds.get(commit);
      if (!id) {
        return null;
      }
      const history = historyOf(id);
      return (addedBy.get(filePath) ?? []).some((adder) => history.has(adder));
    },
    commitsBetween(from, to) {
      if (to !== head || head === null || !fullIds.has(from)) {
        return head ? ask().commitsBetween(from, to) : null;
      }
      const id = fullIds.get(from);
      const headHistory = historyOf(head);
      // `from` is an ancestor of HEAD exactly when it is in HEAD's history; the commits between
      // are then those in HEAD's history and not in `from`'s.
      return id && headHistory.has(id) ? headHistory.size - historyOf(id).size : null;
    },
  };
}

function gitWithInput(args: string[], input: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, stdio: ["pipe", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks).toString("utf8")) : reject(new Error(`git ${args.join(" ")} exited with ${code}`))));
    child.stdin.end(input);
  });
}
