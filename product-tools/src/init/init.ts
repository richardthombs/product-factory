// SPDX-License-Identifier: GPL-3.0-or-later
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { workspaceAt } from "../config/workspace.js";
import { createProduct } from "../commands/createProduct.js";
import { listFilesRecursive } from "../util/fs.js";
import { packageInfo } from "../util/packageInfo.js";
import { planBlock, type BlockSpec, type BlockStyle } from "./blocks.js";
import { HOOK_FILE, HOOKS_FOLDER, planHook } from "./hook.js";
import { planPackageJson } from "./packageJson.js";

export type InitOptions = {
  /** Any folder in the repository. Defaults to the current folder. */
  cwd?: string;
  /** Record the product with this name and description. Both or neither. */
  name?: string;
  description?: string;
  /** Replace blocks whose text was edited by hand. */
  replaceEditedBlocks?: boolean;
  actorType?: "agent" | "human" | "system";
  actorId?: string;
  occurredAt?: string;
};

export type InitResult = {
  root: string;
  /** What init changed, one line each. Empty when there was nothing to do. */
  changes: string[];
  /** Things init left alone that someone may want to look at. */
  warnings: string[];
  /** What init left for a person to do, with the exact text to add. */
  notes: string[];
};

/** Something stops init before it changes anything. */
export class InitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitError";
  }
}

type BlockFile = { file: string; template: string; name: string; style: BlockStyle; label: string };

const BLOCK_FILES: BlockFile[] = [
  { file: "AGENTS.md", template: "agent-instructions.md", name: "agent-instructions", style: "html", label: "agent instructions" },
  { file: ".gitattributes", template: "gitattributes.txt", name: "line-endings", style: "hash", label: "line-ending rules" },
  { file: ".gitignore", template: "gitignore.txt", name: "ignore-rules", style: "hash", label: "ignore rules" },
];

/**
 * Adds Product Factory to an existing Git repository without disturbing its
 * files: the product events and model folders, the agent instructions in
 * AGENTS.md, and line-ending and ignore rules, each in a delimited block, and,
 * when asked, the product itself. Everything that could stop it is checked
 * first, so it either completes or changes nothing. Running it again changes nothing.
 */
export async function init(options: InitOptions = {}): Promise<InitResult> {
  const root = gitRoot(options.cwd ?? process.cwd());
  const workspace = workspaceAt(root);
  const folders = {
    productEvents: relativeFolder(root, workspace.productEvents),
    productModel: relativeFolder(root, workspace.productModel),
    // The configured folder, not PRODUCT_TEST_EVENTS_DIR, which only redirects one run.
    testEvents: relativeFolder(root, path.resolve(root, workspace.config.folders.testEvents)),
    branchDelta: relativeFolder(root, workspace.branchDelta),
  };

  const name = options.name?.trim();
  const description = options.description?.trim();
  if ((name === undefined) !== (description === undefined) || name === "" || description === "") {
    throw new InitError("To record the product, give both --name and --description.");
  }
  if (name !== undefined) {
    const existing = (await listFilesRecursive(workspace.productEvents).catch(() => [] as string[])).filter((file) => /\.ya?ml$/i.test(file));
    if (existing.length > 0) {
      throw new InitError(
        `A product already exists: ${folders.productEvents}/ has ${existing.length} product event file(s), so init will not record another. ` +
          "Run init without --name and --description to complete the rest of the setup.",
      );
    }
  }

  // A new file gets the line endings Git checks files out with here, so adding it raises no line-ending warning.
  const newFileEol = gitConfig(root, "core.autocrlf") === "true" ? "\r\n" : "\n";

  // Plan every block before writing anything, so a problem in one file leaves every file as it was.
  const planned: Array<{ block: BlockFile; plan: ReturnType<typeof planBlock> }> = [];
  for (const block of BLOCK_FILES) {
    const filePath = path.join(root, block.file);
    const existing = existsSync(filePath) ? await readFile(filePath, "utf8") : null;
    const spec = await blockSpec(block, folders);
    planned.push({ block, plan: planBlock(existing, spec, { replaceEdited: options.replaceEditedBlocks, newFileEol }) });
  }
  const problems = planned.flatMap(({ block, plan }) => (plan.action === "invalid" ? plan.problems.map((problem) => `${block.file}: ${problem}.`) : []));

  // The hook runs the pinned version: the development dependency with a package.json, otherwise that exact version through npx.
  const own = packageInfo();
  const packageJsonPath = path.join(root, "package.json");
  const hasPackageJson = existsSync(packageJsonPath);
  const checkCommand = hasPackageJson ? "npx --no -- product-factory check" : `npx --yes ${own.name}@${own.version} check`;
  const hookSpec = await blockSpec({ template: "pre-push.sh", name: "pre-push", style: "hash" }, { checkCommand });
  const hook = await planHook(root, hookSpec, checkCommand, { replaceEdited: options.replaceEditedBlocks });
  if (hook.block?.action === "invalid") {
    problems.push(...hook.block.problems.map((problem) => `${HOOK_FILE}: ${problem}.`));
  }
  let packageJson: ReturnType<typeof planPackageJson> | undefined;
  if (hasPackageJson) {
    try {
      packageJson = planPackageJson(await readFile(packageJsonPath, "utf8"), own.name, own.version, { prepare: hook.ours && (hook.turnOn || hook.alreadyOn) });
    } catch (error) {
      problems.push(`${(error as Error).message}.`);
    }
  }
  if (problems.length > 0) {
    throw new InitError(
      `init changed nothing, because the Product Factory delimiters in these files need fixing by hand first:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    );
  }

  const changes: string[] = [];
  const warnings: string[] = [];
  for (const folder of [workspace.productEvents, workspace.productModel]) {
    if (!existsSync(folder)) {
      await mkdir(folder, { recursive: true });
      changes.push(`Created ${relativeFolder(root, folder)}/.`);
    }
  }
  for (const { block, plan } of planned) {
    const filePath = path.join(root, block.file);
    switch (plan.action) {
      case "create":
        await writeFile(filePath, plan.text, "utf8");
        changes.push(`Created ${block.file} with Product Factory's ${block.label}.`);
        break;
      case "add":
        await writeFile(filePath, plan.text, "utf8");
        changes.push(`Added Product Factory's ${block.label} to ${block.file}.`);
        break;
      case "replace":
        await writeFile(filePath, plan.text, "utf8");
        changes.push(`Updated Product Factory's ${block.label} in ${block.file}${plan.fromVersion !== null ? ` from version ${plan.fromVersion}` : ""}.`);
        break;
      case "edited":
        warnings.push(
          `Product Factory's ${block.label} in ${block.file} were edited by hand, so they were left as they are. ` +
            "Run init with --replace-edited-blocks to replace them with the current version.",
        );
        break;
      case "unchanged":
      case "invalid":
        break;
    }
  }

  if (hook.text !== undefined) {
    const hookPath = path.join(root, HOOK_FILE);
    await mkdir(path.dirname(hookPath), { recursive: true });
    await writeFile(hookPath, hook.text, "utf8");
    await chmod(hookPath, 0o755);
    // Staged as executable, so the hook runs on Linux and macOS even when committed from Windows.
    execFileSync("git", ["add", "--chmod=+x", "--", HOOK_FILE], { cwd: root, stdio: "ignore" });
    changes.push(hook.block?.action === "create" ? `Created ${HOOK_FILE}, which runs product-factory check before a push to the default branch.` : `Updated ${HOOK_FILE}.`);
  } else if (hook.block?.action === "edited") {
    warnings.push(`Product Factory's part of ${HOOK_FILE} was edited by hand, so it was left as it is. Run init with --replace-edited-blocks to replace it with the current version.`);
  }
  if (hook.turnOn) {
    execFileSync("git", ["config", "core.hooksPath", HOOKS_FOLDER], { cwd: root, stdio: "ignore" });
    changes.push(`Turned the pre-push hook on: Git now runs this repository's hooks from ${HOOKS_FOLDER}.`);
  }
  if (packageJson?.text !== undefined) {
    await writeFile(packageJsonPath, packageJson.text, "utf8");
  }
  changes.push(...(packageJson?.changes ?? []));
  const notes = [...hook.notes, ...(packageJson?.notes ?? [])];

  if (name !== undefined && description !== undefined) {
    const result = await createProduct({
      name,
      description,
      eventsRoot: workspace.productEvents,
      modelRoot: workspace.productModel,
      actorType: options.actorType,
      actorId: options.actorId,
      occurredAt: options.occurredAt,
    });
    changes.push(`Recorded the product ${result.productId} in ${result.eventId}.`);
  }

  return { root, changes, warnings, notes };
}

/** The top folder of the Git repository holding a folder. */
function gitRoot(cwd: string): string {
  try {
    return path.resolve(execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
  } catch {
    throw new InitError(
      `Product Factory needs Git: ${path.resolve(cwd)} is not inside a Git repository. Run git init there, or run init inside an existing repository.`,
    );
  }
}

function gitConfig(root: string, key: string): string | undefined {
  try {
    return execFileSync("git", ["config", "--get", key], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().toLowerCase();
  } catch {
    return undefined;
  }
}

function relativeFolder(root: string, folder: string): string {
  return path.relative(root, folder).replaceAll("\\", "/");
}

/** The block a template describes, with the repository's folders filled in. */
export async function blockSpec(block: Pick<BlockFile, "template" | "name" | "style">, values: Record<string, string>): Promise<BlockSpec> {
  const raw = (await readFile(path.join(templatesFolder(), block.template), "utf8")).replace(/\r\n/g, "\n");
  const [first, ...rest] = raw.split("\n");
  const version = /^product-factory-template-version: (\d+)$/.exec(first);
  if (!version) {
    throw new Error(`The template ${block.template} does not start with its product-factory-template-version line`);
  }
  const content = rest.join("\n").replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = values[key];
    if (value === undefined) {
      throw new Error(`The template ${block.template} uses an unknown placeholder ${match}`);
    }
    return value;
  });
  return { name: block.name, style: block.style, version: Number(version[1]), content };
}

/** The templates folder: at the package root, above both the sources and the compiled code. */
export function templatesFolder(): string {
  let folder = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = path.join(folder, "templates");
    if (existsSync(path.join(candidate, "agent-instructions.md"))) {
      return candidate;
    }
    const parent = path.dirname(folder);
    if (parent === folder) {
      throw new Error("Cannot find Product Factory's templates folder");
    }
    folder = parent;
  }
}
