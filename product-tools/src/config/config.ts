import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";

/** The optional configuration file, at the repository root. */
export const CONFIG_FILE_NAME = "product-factory.config.json";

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

  const problems: string[] = [];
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
  const file = path.join(path.resolve(repositoryRoot), CONFIG_FILE_NAME);

  let text: string;
  try {
    text = await readFile(file, "utf8");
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

  const parsed = value as { testResults?: { platforms?: Platform[]; sources?: TestResultSourceConfig[] } };
  return {
    file,
    testResults: {
      platforms: parsed.testResults?.platforms ?? [],
      sources: parsed.testResults?.sources ?? [],
    },
  };
}

export function defaultConfig(): ProductFactoryConfig {
  return { file: null, testResults: { platforms: [], sources: [] } };
}
