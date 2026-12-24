// SPDX-License-Identifier: GPL-3.0-or-later
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_FILE_NAME, PLATFORMS, type GitHubActionsSourceConfig, type Platform } from "../config/config.js";
import { workspaceAt } from "../config/workspace.js";
import { createProduct } from "../commands/createProduct.js";
import { listFilesRecursive } from "../util/fs.js";
import { packageInfo } from "../util/packageInfo.js";
import { planBlock, type BlockSpec, type BlockStyle } from "./blocks.js";
import { CI, CI_SYSTEMS, defaultBranch, existingPipelineNote, GITHUB_SOURCE_SETTINGS, githubSource, pipelineValues, planPipeline, type CiSystem } from "./ci.js";
import { planConfig } from "./config.js";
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
  /** The CI system to write a pipeline for, as given: github-actions or azure-pipelines. */
  ci?: string;
  /** The platforms test results are expected from, as given, in order. */
  platforms?: string[];
  /** Whether to add a test result source for the pipeline. Defaults to true. */
  testResultsSource?: boolean;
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

export type BlockFile = { file: string; template: string; name: string; style: BlockStyle; label: string };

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
  const ci = ciChoice(options.ci);
  const platforms = platformChoice(options.platforms);
  const root = gitRoot(options.cwd ?? process.cwd());
  const workspace = workspaceAt(root);
  const folders = repositoryFolders(root);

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
  for (const { block, spec } of await sharedFileBlocks(root)) {
    const filePath = path.join(root, block.file);
    const existing = existsSync(filePath) ? await readFile(filePath, "utf8") : null;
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
  // Product Factory's own repository runs the command it builds; npm cannot install a package into itself.
  const ownPackage = hasPackageJson && packageName(await readFile(packageJsonPath, "utf8")) === own.name;
  if (hasPackageJson && !ownPackage) {
    try {
      packageJson = planPackageJson(await readFile(packageJsonPath, "utf8"), own.name, own.version, { prepare: hook.ours && (hook.turnOn || hook.alreadyOn) });
    } catch (error) {
      problems.push(`${(error as Error).message}.`);
    }
  }

  // The pipeline for the chosen CI system, and the test result source that finds what it keeps.
  const notes: string[] = [];
  let pipeline: { plan: Awaited<ReturnType<typeof planPipeline>> } | undefined;
  let source: GitHubActionsSourceConfig | undefined;
  if (ci !== undefined) {
    const values = pipelineValues({
      ci,
      platforms: platforms ?? workspace.config.testResults.platforms,
      defaultBranch: defaultBranch(root),
      testEvents: folders.testEvents,
      checkCommand,
      hasPackageJson,
      hasPackageLock: existsSync(path.join(root, "package-lock.json")),
    });
    const spec = await blockSpec({ template: CI[ci].template, name: CI[ci].block, style: "hash" }, values);
    const plan = await planPipeline(root, ci, spec, { replaceEdited: options.replaceEditedBlocks, newFileEol });
    pipeline = { plan };
    if (plan.block?.action === "invalid") {
      problems.push(...plan.block.problems.map((problem) => `${CI[ci].file}: ${problem}.`));
    }
    if (!plan.ours) {
      notes.push(existingPipelineNote(ci, checkCommand));
    }
    const created = plan.block?.action === "create";
    if (options.testResultsSource !== false) {
      if (ci === "github-actions") {
        const found = githubSource(root);
        const configured = workspace.config.testResults.sources.some((existing) => existing.type === "github-actions" && existing.workflow === GITHUB_SOURCE_SETTINGS.workflow);
        if ("source" in found) {
          source = found.source;
        } else if (!configured) {
          notes.push(
            `init added no test result source, because ${found.reason}. To fetch the workflow's test results, add this to testResults.sources in ${CONFIG_FILE_NAME}, ` +
              `with the GitHub repository in place of OWNER/NAME: ${JSON.stringify({ name: GITHUB_SOURCE_SETTINGS.name, type: GITHUB_SOURCE_SETTINGS.type, repository: "OWNER/NAME", workflow: GITHUB_SOURCE_SETTINGS.workflow, artifact: GITHUB_SOURCE_SETTINGS.artifact, tokenVariable: GITHUB_SOURCE_SETTINGS.tokenVariable })}`,
          );
        }
      } else if (created) {
        notes.push(
          "init added no test result source, because Product Factory cannot fetch test results from Azure Pipelines yet. " +
            "The pipeline already keeps each platform's results as a test-events-<platform> artifact, ready for when it can.",
        );
      }
    }
    if (created) {
      if (ci === "azure-pipelines") {
        notes.push(
          `With Azure Repos, a pipeline runs on pull requests only through a branch policy: in Azure DevOps, create a pipeline from ${CI[ci].file}, ` +
            `then add it as a build validation policy on the ${defaultBranch(root)} branch.`,
        );
      }
      if (!hasPackageJson) {
        notes.push(`Replace the Run tests step in ${CI[ci].file} with the command that runs your tests; until then the pipeline's test jobs fail on purpose.`);
      }
      notes.push(
        `The pipeline keeps the test results your tests write to ${folders.testEvents}/. With vitest, Product Factory's reporter writes them: in your vitest configuration, ` +
          `import { ProductTestReporter } from "${own.name}/vitest" and set reporters: ["default", new ProductTestReporter()].`,
      );
    }
  }
  const configPath = path.join(root, CONFIG_FILE_NAME);
  const configPlan = planConfig(existsSync(configPath) ? await readFile(configPath, "utf8") : null, { platforms, source }, { newFileEol });
  if (configPlan.problem !== undefined) {
    problems.push(configPlan.problem);
  }

  if (problems.length > 0) {
    throw new InitError(`init changed nothing, because these need fixing by hand first:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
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

  if (ci !== undefined && pipeline?.plan.block) {
    const file = CI[ci].file;
    const block = pipeline.plan.block;
    if (block.action === "create" || block.action === "replace") {
      const filePath = path.join(root, file);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, block.text, "utf8");
      changes.push(block.action === "create" ? `Created ${file}, the ${CI[ci].label}, which runs the tests and product-factory check.` : `Updated the ${CI[ci].label} in ${file}.`);
    } else if (block.action === "edited") {
      warnings.push(`The ${CI[ci].label} in ${file} was edited by hand, so it was left as it is. Run init with --replace-edited-blocks to replace it with the current version.`);
    }
  }
  if (configPlan.text !== undefined) {
    await writeFile(configPath, configPlan.text, "utf8");
  }
  changes.push(...configPlan.changes);
  if (ownPackage) {
    warnings.push(`package.json is Product Factory's own package, which does not pin itself, so init left package.json as it is.`);
  }
  notes.unshift(...hook.notes, ...(packageJson?.notes ?? []));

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

/** The name in a package.json, or undefined when it has none or is not valid JSON, which planPackageJson reports. */
function packageName(text: string): string | undefined {
  try {
    const name = (JSON.parse(text) as { name?: unknown }).name;
    return typeof name === "string" ? name : undefined;
  } catch {
    return undefined;
  }
}

/** The CI system chosen, checked before anything changes. */
export function ciChoice(value: string | undefined): CiSystem | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!(CI_SYSTEMS as readonly string[]).includes(value)) {
    throw new InitError(`Unknown CI system '${value}'. Choose one of: ${CI_SYSTEMS.join(", ")}. init changed nothing.`);
  }
  return value as CiSystem;
}

/** The platforms chosen, checked before anything changes. */
export function platformChoice(values: string[] | undefined): Platform[] | undefined {
  if (values === undefined || values.length === 0) {
    return undefined;
  }
  for (const value of values) {
    if (!(PLATFORMS as readonly string[]).includes(value)) {
      throw new InitError(`Unknown platform '${value}'. Choose from: ${PLATFORMS.join(", ")}. init changed nothing.`);
    }
  }
  const repeated = values.find((value, index) => values.indexOf(value) !== index);
  if (repeated !== undefined) {
    throw new InitError(`The platform '${repeated}' is given more than once. init changed nothing.`);
  }
  return values as Platform[];
}

/** The top folder of the Git repository holding a folder. */
export function gitRoot(cwd: string): string {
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

/** The repository's folders, relative to its root, as the templates name them. */
function repositoryFolders(root: string): Record<"productEvents" | "productModel" | "testEvents" | "branchDelta" | "todoEvents" | "todoList", string> {
  const workspace = workspaceAt(root);
  return {
    productEvents: relativeFolder(root, workspace.productEvents),
    productModel: relativeFolder(root, workspace.productModel),
    // The configured folder, not PRODUCT_TEST_EVENTS_DIR, which only redirects one run.
    testEvents: relativeFolder(root, path.resolve(root, workspace.config.folders.testEvents)),
    branchDelta: relativeFolder(root, workspace.branchDelta),
    todoEvents: relativeFolder(root, workspace.todoEvents),
    todoList: relativeFolder(root, workspace.todoList),
  };
}

/** The blocks init writes into files it shares with the repository (AGENTS.md, .gitattributes and .gitignore), for a repository's root. */
export async function sharedFileBlocks(root: string): Promise<Array<{ block: BlockFile; spec: BlockSpec }>> {
  const folders = repositoryFolders(root);
  return Promise.all(BLOCK_FILES.map(async (block) => ({ block, spec: await blockSpec(block, folders) })));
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
