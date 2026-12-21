// SPDX-License-Identifier: GPL-3.0-or-later
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { planBlock, renderBlock, type BlockPlan, type BlockSpec } from "./blocks.js";

export const HOOKS_FOLDER = ".githooks";
export const HOOK_FILE = `${HOOKS_FOLDER}/pre-push`;
const HOOK_BLOCK_NAME = "pre-push";

export type HookPlan = {
  /** The hook file's new text, when init writes it. */
  text?: string;
  /** Whether the hook in .githooks is Product Factory's, so init may turn it on. */
  ours: boolean;
  /** Whether Git should be pointed at .githooks. */
  turnOn: boolean;
  /** Whether Git already runs hooks from .githooks. */
  alreadyOn: boolean;
  block: BlockPlan | null;
  /** What init leaves for a person to do, with the exact line to add. */
  notes: string[];
};

/**
 * Works out how to install the pre-push hook. The hook is .githooks/pre-push,
 * holding a Product Factory block. Git is pointed at .githooks only when it
 * still uses its own hooks folder and that folder has no active hooks, because
 * pointing it elsewhere would silently switch those hooks off. A pre-push hook
 * someone else wrote is never changed.
 */
export async function planHook(root: string, spec: BlockSpec, checkCommand: string, options: { replaceEdited?: boolean } = {}): Promise<HookPlan> {
  const notes: string[] = [];
  const hookPath = path.join(root, HOOK_FILE);
  let text: string | undefined;
  let ours = true;
  let block: BlockPlan | null = null;

  if (existsSync(hookPath)) {
    const existing = await readFile(hookPath, "utf8");
    if (existing.includes(`BEGIN product-factory ${HOOK_BLOCK_NAME} `) || existing.includes(`END product-factory ${HOOK_BLOCK_NAME}`)) {
      block = planBlock(existing, spec, options);
      if (block.action === "replace") {
        text = block.text;
      }
    } else {
      ours = false;
      notes.push(
        `${HOOK_FILE} already exists and is not Product Factory's, so init left it as it is. ` +
          `To check pushes with Product Factory, add this line to it: ${checkCommand} --base origin/main || exit 1`,
      );
    }
  } else {
    text = `#!/bin/sh\n${renderBlock(spec, "\n")}`;
    block = { action: "create", text };
  }

  const hooksPath = gitConfigRaw(root, "core.hooksPath");
  const alreadyOn = hooksPath !== undefined && normaliseFolder(hooksPath) === HOOKS_FOLDER;
  let turnOn = false;
  if (!alreadyOn && ours) {
    const callOurs = `.githooks/pre-push "$@" || exit 1`;
    if (hooksPath !== undefined) {
      notes.push(
        `Git runs this repository's hooks from ${hooksPath}, so init did not point it at ${HOOKS_FOLDER}, which would switch those hooks off. ` +
          `To check pushes with Product Factory, add this line to ${hooksPath}/pre-push, creating it if there is none, before anything reads its input: ${callOurs}`,
      );
    } else {
      const defaultFolder = gitPath(root, "hooks");
      const active = activeHooks(defaultFolder);
      if (active.length > 0) {
        notes.push(
          `This repository has active Git hooks in ${path.relative(root, defaultFolder).replaceAll("\\", "/")} (${active.join(", ")}), so init did not point Git at ${HOOKS_FOLDER}, which would switch them off. ` +
            `To check pushes with Product Factory, add this line to pre-push there, creating it if there is none, before anything reads its input: ${callOurs}`,
        );
      } else {
        turnOn = true;
      }
    }
  }

  return { text, ours, turnOn, alreadyOn, block, notes };
}

/** Git configuration value as written, or undefined when unset. */
export function gitConfigRaw(root: string, key: string): string | undefined {
  try {
    const value = execFileSync("git", ["config", "--get", key], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

function gitPath(root: string, name: string): string {
  return path.resolve(root, execFileSync("git", ["rev-parse", "--git-path", name], { cwd: root, encoding: "utf8" }).trim());
}

/** Hook files Git would run from a folder: everything except Git's .sample examples. */
function activeHooks(folder: string): string[] {
  if (!existsSync(folder)) {
    return [];
  }
  return readdirSync(folder)
    .filter((name) => !name.endsWith(".sample") && statSync(path.join(folder, name)).isFile())
    .sort();
}

function normaliseFolder(folder: string): string {
  return folder.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
}
