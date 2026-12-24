import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runFetchTestResults } from "../src/commands/fetchTestResults.js";
import { CONFIG_FILE_NAME, ConfigError, loadConfig, validateConfig } from "../src/config/config.js";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function tempRepository(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "config-"));
  tempDirs.push(root);
  return root;
}

describe("configuration file", () => {
  it("gives every setting its default when the repository has no configuration file [TEST-219]", async () => {
    const root = await tempRepository();
    expect(await loadConfig(root)).toEqual({
      file: null,
      folders: { productEvents: "product-events", productModel: "product-model", testEvents: "test-events", branchDelta: "branch-delta", todoEvents: "todo-events" },
      files: { todoList: "TODO.md" },
      testResults: { platforms: [], sources: [] },
    });

    const lines: string[] = [];
    expect(await runFetchTestResults([], { cwd: root, log: (line) => lines.push(line) })).toBe(0);
    expect(lines.join("\n")).toContain("No test result sources are configured");
  });

  it("accepts every JSON example in the configuration documentation [TEST-220]", async () => {
    const documentation = await readFile(path.join(repoRoot, "docs", "configuration.md"), "utf8");
    const examples = [...documentation.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]));
    expect(examples.length).toBeGreaterThanOrEqual(4);
    for (const example of examples) {
      expect(validateConfig(example), JSON.stringify(example)).toEqual([]);
    }

    // This repository's own configuration is the last example.
    const own = JSON.parse(await readFile(path.join(repoRoot, CONFIG_FILE_NAME), "utf8"));
    expect(own).toEqual(examples.at(-1));
  });

  it("rejects invalid configurations, naming the file and the setting [TEST-221]", async () => {
    const github = { name: "github", type: "github-actions", repository: "owner/name", workflow: "ci.yml", artifact: "test-events", tokenVariable: "GITHUB_TOKEN" };
    const cases: Array<[unknown, string]> = [
      [{ testResult: {} }, "testResult: is not a known setting"],
      [{ testResults: { platforms: ["linux", "mac"] } }, 'testResults.platforms[1]: must be one of "linux", "windows", "macos"'],
      [{ testResults: { sources: [{ name: "x", type: "ftp", path: "/x" }] } }, 'testResults.sources[0].type: must be one of "folder", "github-actions"'],
      [{ testResults: { sources: [{ ...github, tokenVariable: undefined }] } }, "testResults.sources[0].tokenVariable: is required"],
      [{ testResults: { sources: [github, { name: "github", type: "folder", path: "x" }] } }, "testResults.sources[1].name: 'github' is used by more than one source"],
      [{ testResults: { platforms: "linux" } }, "testResults.platforms: must be array"],
    ];

    for (const [config, problem] of cases) {
      const root = await tempRepository();
      await writeFile(path.join(root, CONFIG_FILE_NAME), JSON.stringify(config), "utf8");
      const error = await loadConfig(root).then(() => null, (caught: unknown) => caught);
      expect(error, JSON.stringify(config)).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).file).toBe(path.join(root, CONFIG_FILE_NAME));
      expect((error as ConfigError).problems, JSON.stringify(config)).toContain(problem);
      expect((error as ConfigError).message).toContain(path.join(root, CONFIG_FILE_NAME));
    }

    const root = await tempRepository();
    await writeFile(path.join(root, CONFIG_FILE_NAME), "{ not json", "utf8");
    await expect(loadConfig(root)).rejects.toThrow(/is not valid JSON/);
  });
});
