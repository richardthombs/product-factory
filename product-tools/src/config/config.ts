// SPDX-License-Identifier: LGPL-3.0-or-later
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";

import { CONFIG_FILE_NAME } from "../util/repositoryRoot.js";

/** The optional configuration file, at the repository root. */
export { CONFIG_FILE_NAME };

/** The folders Product Factory uses, relative to the repository root, when the configuration names none. */
export const DEFAULT_FOLDERS = {
  productEvents: "product-events",
  productModel: "product-model",
  testEvents: "test-events",
  branchDelta: "branch-delta",
  todoEvents: "todo-events",
} as const;

/** The files Product Factory generates, relative to the repository root, when the configuration names none. */
export const DEFAULT_FILES = {
  todoList: "TODO.md",
} as const;

export type FileName = keyof typeof DEFAULT_FILES;
const FILE_NAMES = Object.keys(DEFAULT_FILES) as FileName[];

export type FolderName = keyof typeof DEFAULT_FOLDERS;
const FOLDER_NAMES = Object.keys(DEFAULT_FOLDERS) as FolderName[];

// Built with path rather than new URL(..., import.meta.url), which bundlers rewrite into asset URLs.
export const CONFIG_SCHEMA_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "schemas", "product-factory.config.v1.schema.json");

export const PLATFORMS = ["linux", "windows", "macos"] as const;
export type Platform = (typeof PLATFORMS)[number];

export type FolderSourceConfig = {
  name: string;
  type: "folder";
  path: string;
};

export type GitHubActionsSourceConfig = {
  name: string;
  type: "github-actions";
  repository: string;
  workflow: string;
  artifact: string;
  tokenVariable: string;
  apiUrl?: string;
};

export type TestResultSourceConfig = FolderSourceConfig | GitHubActionsSourceConfig;

/** The configuration with every default applied. */
export type ProductFactoryConfig = {
  /** The file it was read from, or null when the repository has none. */
  file: string | null;
  /** Each folder relative to the repository root, with forward slashes. */
  folders: Record<FolderName, string>;
  /** Each generated file relative to the repository root, with forward slashes. */
  files: Record<FileName, string>;
  testResults: {
    /** Platforms results are expected from. Empty when none are listed. */
    platforms: Platform[];
    /** Places fetch-test-results imports runs from. Empty when none are listed. */
    sources: TestResultSourceConfig[];
  };
};

export class ConfigError extends Error {
  readonly file: string;
  readonly problems: string[];

  constructor(file: string, problems: string[]) {
    super(`The configuration file ${file} is invalid:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.name = "ConfigError";
    this.file = file;
    this.problems = problems;
  }
}

type Validator = NonNullable<ReturnType<Ajv2020["getSchema"]>>;
let validators: { config: Validator; sources: Record<TestResultSourceConfig["type"], Validator> } | undefined;

function schemaValidators() {
  if (!validators) {
    const schema = JSON.parse(readFileSync(CONFIG_SCHEMA_PATH, "utf8")) as { $id: string };
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    ajv.addSchema(schema);
    const get = (ref: string) => {
      const validate = ajv.getSchema(ref);
      if (!validate) {
        throw new Error(`The configuration schema has no ${ref}`);
      }
      return validate;
    };
    validators = {
      config: get(schema.$id),
      sources: { folder: get(`${schema.$id}#/$defs/folderSource`), "github-actions": get(`${schema.$id}#/$defs/githubActionsSource`) },
    };
  }
  return validators;
}

/**
 * Checks a parsed configuration against the schema and the rules the schema
 * cannot express. Returns the problems found, each naming the setting, or an
 * empty list.
 */
export function validateConfig(value: unknown): string[] {
  const { config, sources: sourceValidators } = schemaValidators();
  if (!config(value)) {
    // Each source is checked against every kind of source, so explain a source's
    // problems against the kind it declares instead.
    const messages = describeErrors((config.errors ?? []).filter((error) => !/^\/testResults\/sources\/\d+/.test(error.instancePath) && error.keyword !== "oneOf"));
    const sources = (value as { testResults?: { sources?: unknown } }).testResults?.sources;
    if (Array.isArray(sources)) {
      sources.forEach((source, index) => {
        const prefix = `/testResults/sources/${index}`;
        const declared = (source as { type?: unknown } | null)?.type;
        const validate = typeof declared === "string" ? sourceValidators[declared as TestResultSourceConfig["type"]] : undefined;
        if (!validate) {
          messages.push(`${settingName(prefix)}.type: must be one of ${Object.keys(sourceValidators).map((kind) => JSON.stringify(kind)).join(", ")}`);
        } else if (!validate(source)) {
          messages.push(...describeErrors((validate.errors ?? []).map((error) => ({ ...error, instancePath: `${prefix}${error.instancePath}` }))));
        }
      });
    }
    return [...new Set(messages)];
  }

  const settings = value as { folders?: Partial<Record<FolderName, string>>; files?: Partial<Record<FileName, string>> };
  const problems: string[] = [...folderProblems(settings.folders ?? {})];
  if (problems.length === 0) {
    problems.push(...fileProblems(settings.files ?? {}, resolvedFolders(settings.folders ?? {})));
  }
  const sources = (value as { testResults?: { sources?: Array<{ name: string }> } }).testResults?.sources ?? [];
  const seen = new Set<string>();
  sources.forEach((source, index) => {
    if (seen.has(source.name)) {
      problems.push(`testResults.sources[${index}].name: '${source.name}' is used by more than one source`);
    }
    seen.add(source.name);
  });
  return problems;
}

/** A folder relative to the repository root, with forward slashes and no "." parts. */
function normaliseFolder(folder: string): string {
  return path.posix.normalize(folder.replaceAll("\\", "/")).replace(/\/+$/, "");
}

/**
 * Folders must be inside the repository and must not be the root itself, and no
 * folder may contain another: rebuilding replaces the product model folder, so
 * an events folder inside it would be lost.
 */
function folderProblems(folders: Partial<Record<FolderName, string>>): string[] {
  const problems: string[] = [];
  const resolved: Array<[FolderName, string]> = [];
  for (const name of FOLDER_NAMES) {
    const folder = folders[name];
    if (folder === undefined) {
      resolved.push([name, DEFAULT_FOLDERS[name]]);
      continue;
    }
    const normalised = normaliseFolder(folder);
    if (path.isAbsolute(folder) || path.win32.isAbsolute(folder) || /^[A-Za-z]:/.test(folder)) {
      problems.push(`folders.${name}: '${folder}' must be relative to the repository root`);
    } else if (normalised === ".." || normalised.startsWith("../")) {
      problems.push(`folders.${name}: '${folder}' is outside the repository`);
    } else if (normalised === "." || normalised === "") {
      problems.push(`folders.${name}: '${folder}' is the repository root; choose a folder inside it`);
    } else {
      resolved.push([name, normalised]);
    }
  }
  if (problems.length > 0) {
    return problems;
  }
  for (const [index, [name, folder]] of resolved.entries()) {
    for (const [otherName, other] of resolved.slice(index + 1)) {
      const lower = folder.toLowerCase();
      const otherLower = other.toLowerCase();
      // Compared without case, because Windows and macOS file systems usually ignore it.
      if (lower === otherLower) {
        problems.push(`folders.${otherName}: '${other}' is also used for folders.${name}`);
      } else if (otherLower.startsWith(`${lower}/`) || lower.startsWith(`${otherLower}/`)) {
        const [outer, inner] = otherLower.startsWith(`${lower}/`) ? [name, otherName] : [otherName, name];
        problems.push(`folders.${inner}: must not be inside folders.${outer}`);
      }
    }
  }
  return problems;
}

/** Each folder's setting, or its default, normalised. Only for folders that passed folderProblems. */
function resolvedFolders(folders: Partial<Record<FolderName, string>>): Record<FolderName, string> {
  return Object.fromEntries(FOLDER_NAMES.map((name) => [name, folders[name] === undefined ? DEFAULT_FOLDERS[name] : normaliseFolder(folders[name]!)])) as Record<FolderName, string>;
}

/**
 * Generated files must be inside the repository and outside every folder:
 * rebuilding clears the product model folder, and the events folders hold only events.
 */
function fileProblems(files: Partial<Record<FileName, string>>, folders: Record<FolderName, string>): string[] {
  const problems: string[] = [];
  for (const name of FILE_NAMES) {
    const file = files[name];
    if (file === undefined) {
      continue;
    }
    const normalised = normaliseFolder(file);
    if (path.isAbsolute(file) || path.win32.isAbsolute(file) || /^[A-Za-z]:/.test(file)) {
      problems.push(`files.${name}: '${file}' must be relative to the repository root`);
    } else if (normalised === ".." || normalised.startsWith("../")) {
      problems.push(`files.${name}: '${file}' is outside the repository`);
    } else if (normalised === "." || normalised === "") {
      problems.push(`files.${name}: '${file}' is the repository root; name a file`);
    } else {
      const lower = normalised.toLowerCase();
      for (const folderName of FOLDER_NAMES) {
        const folder = folders[folderName].toLowerCase();
        if (lower === folder || lower.startsWith(`${folder}/`)) {
          problems.push(`files.${name}: must not be inside folders.${folderName}`);
        }
      }
    }
  }
  return problems;
}

function describeErrors(errors: ErrorObject[]): string[] {
  return errors.map((error) => {
    const setting = settingName(error.instancePath);
    switch (error.keyword) {
      case "additionalProperties":
        return `${joinSetting(setting, String(error.params.additionalProperty))}: is not a known setting`;
      case "required":
        return `${joinSetting(setting, String(error.params.missingProperty))}: is required`;
      case "enum":
        return `${setting}: must be one of ${(error.params.allowedValues as unknown[]).map((allowed) => JSON.stringify(allowed)).join(", ")}`;
      default:
        return `${setting || "the file"}: ${error.message ?? "is invalid"}`;
    }
  });
}

/** "/testResults/sources/0/name" becomes "testResults.sources[0].name". */
function settingName(instancePath: string): string {
  return instancePath
    .split("/")
    .filter(Boolean)
    .map((part, index) => (/^\d+$/.test(part) ? `[${part}]` : index === 0 ? part : `.${part}`))
    .join("");
}

function joinSetting(parent: string, child: string): string {
  return parent ? `${parent}.${child}` : child;
}

/**
 * Reads product-factory.config.json from the repository root, applying the
 * defaults. A repository without the file gets every default. An unreadable or
 * invalid file throws ConfigError naming the file and each problem.
 */
export async function loadConfig(repositoryRoot: string): Promise<ProductFactoryConfig> {
  return loadConfigSync(repositoryRoot);
}

/** loadConfig for callers that cannot wait, such as the test reporter. The file is small. */
export function loadConfigSync(repositoryRoot: string): ProductFactoryConfig {
  const file = path.join(path.resolve(repositoryRoot), CONFIG_FILE_NAME);

  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return defaultConfig();
    }
    throw new ConfigError(file, [`cannot be read: ${(error as Error).message}`]);
  }

  let value: unknown;
  try {
    // Editors may save a byte order mark, which JSON.parse rejects.
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new ConfigError(file, [`is not valid JSON: ${(error as Error).message}`]);
  }

  const problems = validateConfig(value);
  if (problems.length > 0) {
    throw new ConfigError(file, problems);
  }

  const parsed = value as {
    folders?: Partial<Record<FolderName, string>>;
    files?: Partial<Record<FileName, string>>;
    testResults?: { platforms?: Platform[]; sources?: TestResultSourceConfig[] };
  };
  return {
    file,
    folders: resolvedFolders(parsed.folders ?? {}),
    files: Object.fromEntries(FILE_NAMES.map((name) => [name, parsed.files?.[name] === undefined ? DEFAULT_FILES[name] : normaliseFolder(parsed.files[name]!)])) as Record<FileName, string>,
    testResults: {
      platforms: parsed.testResults?.platforms ?? [],
      sources: parsed.testResults?.sources ?? [],
    },
  };
}

export function defaultConfig(): ProductFactoryConfig {
  return { file: null, folders: { ...DEFAULT_FOLDERS }, files: { ...DEFAULT_FILES }, testResults: { platforms: [], sources: [] } };
}
