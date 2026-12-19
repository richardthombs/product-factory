import { execFileSync } from "node:child_process";

/** The Git questions the test results projection and review UI need answered. */
export interface GitFacts {
  /** Full SHA of HEAD, or null outside a Git checkout. */
  headCommit(): string | null;
  /** Repository-relative paths (with forward slashes) of files under a folder at a commit, or null if the commit is unknown. */
  filesAtCommit(commit: string, folder: string): Set<string> | null;
  /** How many commits `to` is ahead of `from`, or null when `from` is not an ancestor of `to` or is unknown. */
  commitsBetween(from: string, to: string): number | null;
}

/** GitFacts backed by the git command line, with every answer cached. */
export function createGitFacts(repoRoot: string): GitFacts {
  const git = (...args: string[]): string | undefined => {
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
    filesAtCommit(commit, folder) {
      const key = `${commit}:${folder}`;
      if (!files.has(key)) {
        const listing = git("ls-tree", "-r", "--name-only", commit, "--", folder);
        files.set(key, listing === undefined ? null : new Set(listing.split("\n").filter((line) => line.length > 0)));
      }
      return files.get(key) ?? null;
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
