// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { projectValidatedModel } from "../projection/projectModel.js";
import { reconcileEvents } from "../reconciliation/reconcileEvents.js";
import { isRuleConflict, type ReconciliationReport } from "../reconciliation/types.js";
import { listFilesRecursive } from "../util/fs.js";
import { validateEvents } from "../validation/validateEvents.js";

const execFileAsync = promisify(execFile);

/** The checks product-factory check makes, in order; a failure names the one that failed. */
export const CHECK_NAMES = {
  events: "product events are valid",
  model: "committed product model is up to date",
  reconcile: "no reconciliation conflicts with the base branch",
} as const;

export type CheckName = keyof typeof CHECK_NAMES;

/** What a failed check means, for the message that names it. */
export const CHECK_FAILURES: Record<CheckName, string> = {
  events: "the product events are not valid",
  model: "the committed product model is out of date",
  reconcile: "the product events conflict with the base branch",
};

export type CheckOptions = {
  /** The repository root. */
  root: string;
  eventsRoot: string;
  modelRoot: string;
  /** The branch to reconcile against, such as origin/main. */
  baseBranch: string;
};

export type CheckResult =
  | { status: "nothing_to_check"; passed: [] }
  | { status: "passed"; passed: CheckName[]; eventCount: number }
  | { status: "failed"; passed: CheckName[]; failed: CheckName; details: string[]; reconciliation?: ReconciliationReport };

/**
 * Validates the product events, checks that the product model committed in HEAD
 * is what they project to, and reconciles them against a base branch, stopping at
 * the first check that fails. It changes nothing: the model is projected into a
 * temporary folder and compared with the committed one, ignoring carriage returns
 * at line ends. A repository with no product events yet has nothing to check.
 */
export async function check(options: CheckOptions): Promise<CheckResult> {
  const eventFiles = (await listFilesRecursive(options.eventsRoot).catch(() => [] as string[])).filter((file) => /\.ya?ml$/i.test(file));
  if (eventFiles.length === 0) {
    return { status: "nothing_to_check", passed: [] };
  }

  const validation = await validateEvents(options.eventsRoot);
  if (validation.errors.length > 0) {
    return {
      status: "failed",
      passed: [],
      failed: "events",
      details: validation.errors.map((error) => `${path.relative(options.root, error.path) || error.path}: ${error.message}`),
    };
  }

  const differences = await modelDifferences(options, validation.events);
  if (differences.length > 0) {
    return { status: "failed", passed: ["events"], failed: "model", details: differences };
  }

  const reconciliation = await reconcileEvents({ baseBranch: options.baseBranch, eventsRoot: options.eventsRoot, cwd: options.root });
  if (reconciliation.status !== "clean") {
    return {
      status: "failed",
      passed: ["events", "model"],
      failed: "reconcile",
      details: reconciliation.conflicts.map((conflict) =>
        isRuleConflict(conflict)
          ? `${conflict.event_id} cannot be applied on top of ${options.baseBranch}: ${conflict.rule}`
          : `${conflict.event_id} expects ${conflict.entity_id} at revision ${conflict.expected_revision}, but ${options.baseBranch} has revision ${conflict.actual_revision}`,
      ),
      reconciliation,
    };
  }

  return { status: "passed", passed: ["events", "model", "reconcile"], eventCount: validation.events.length };
}

/** The model files that differ between a fresh projection and the model committed in HEAD, as readable lines. */
async function modelDifferences(options: CheckOptions, events: Awaited<ReturnType<typeof validateEvents>>["events"]): Promise<string[]> {
  const projected = await mkdtemp(path.join(os.tmpdir(), "product-factory-check-"));
  try {
    await projectValidatedModel(events, projected);
    const expected = new Map<string, string>();
    for (const file of await listFilesRecursive(projected)) {
      expected.set(path.relative(projected, file).replaceAll("\\", "/"), normalise(await readFile(file, "utf8")));
    }

    const modelPath = path.relative(options.root, options.modelRoot).replaceAll("\\", "/");
    const committed = await committedFiles(options.root, modelPath);
    const lines: string[] = [];
    for (const [file, content] of expected) {
      const actual = committed.get(file);
      if (actual === undefined) {
        lines.push(`${modelPath}/${file} is not committed`);
      } else if (normalise(actual) !== content) {
        lines.push(`${modelPath}/${file} differs from what the events project to`);
      }
    }
    for (const file of committed.keys()) {
      if (!expected.has(file)) {
        lines.push(`${modelPath}/${file} is committed but the events no longer project to it`);
      }
    }
    return lines.sort();
  } finally {
    await rm(projected, { recursive: true, force: true });
  }
}

/** Every file under a folder in HEAD, by path relative to that folder. Empty when there is no commit yet. */
async function committedFiles(root: string, folder: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  let listing: string;
  try {
    listing = (await execFileAsync("git", ["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", folder], { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
  } catch {
    return files;
  }
  const names = listing.split("\0").filter((name) => name.length > 0);
  if (names.length === 0) {
    return files;
  }
  // One git cat-file reads every file, instead of one git show for each.
  const contents = await catFiles(root, names.map((name) => `HEAD:${name}`));
  names.forEach((name, index) => files.set(name.slice(folder.length + 1), contents[index]));
  return files;
}

function catFiles(root: string, objects: string[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = execFile("git", ["cat-file", "--batch"], { cwd: root, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      const output = stdout as unknown as Buffer;
      const results: string[] = [];
      let offset = 0;
      for (let index = 0; index < objects.length; index += 1) {
        const headerEnd = output.indexOf(10, offset);
        const header = output.subarray(offset, headerEnd).toString("utf8");
        const size = Number(header.split(" ")[2]);
        if (!Number.isFinite(size)) {
          reject(new Error(`git cat-file could not read ${objects[index]}: ${header}`));
          return;
        }
        results.push(output.subarray(headerEnd + 1, headerEnd + 1 + size).toString("utf8"));
        offset = headerEnd + 1 + size + 1;
      }
      resolve(results);
    });
    child.stdin?.end(`${objects.join("\n")}\n`);
  });
}

function normalise(content: string): string {
  return content.replace(/\r\n/g, "\n");
}
