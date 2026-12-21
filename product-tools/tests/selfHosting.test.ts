import { readFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../src/init/blocks.js";
import { sharedFileBlocks } from "../src/init/init.js";
import { REPO_ROOT } from "./helpers/cli.js";

/** This repository's file, split into the Product Factory block it holds and the text outside it. */
async function fileWithBlock(file: string): Promise<{ block: string; outside: string; expected: string }> {
  const shared = (await sharedFileBlocks(REPO_ROOT)).find(({ block }) => block.file === file);
  expect(shared, file).toBeDefined();
  const expected = renderBlock(shared!.spec, "\n");
  const text = (await readFile(path.join(REPO_ROOT, file), "utf8")).replace(/\r\n/g, "\n");
  const begin = text.indexOf(expected.split("\n")[0]);
  const endLine = expected.trimEnd().split("\n").at(-1)!;
  const end = text.indexOf(endLine);
  expect(begin, `${file} has no BEGIN line matching init's`).toBeGreaterThanOrEqual(0);
  expect(end, `${file} has no END line matching init's`).toBeGreaterThan(begin);
  return { block: text.slice(begin, end + endLine.length + 1), outside: text.slice(0, begin) + text.slice(end + endLine.length + 1), expected };
}

describe("this repository uses Product Factory the way other repositories do", () => {
  it("checks its product model in CI with the product-factory command built from the checked-out commit [TEST-190]", async () => {
    const workflow = YAML.parse(await readFile(path.join(REPO_ROOT, ".github", "workflows", "product-model.yml"), "utf8"));
    const steps = workflow.jobs["validate-and-project"].steps as Array<{ run?: string; with?: Record<string, unknown> }>;
    const runs = steps.map((step) => step.run ?? "");
    const build = runs.findIndex((run) => run.trim() === "npm run build");
    const check = runs.findIndex((run) => run.includes("node bin/product-factory.js check --base"));
    expect(build).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(build);
    expect(steps[0].with?.["fetch-depth"]).toBe(0);
    for (const run of runs) {
      expect(run).not.toMatch(/\btsx\b|product-tools\/src|npm run (validate-events|rebuild|project-model|reconcile-events|check)\b/);
    }

    // The npm scripts for its own product model run the built command too.
    const scripts = JSON.parse(await readFile(path.join(REPO_ROOT, "package.json"), "utf8")).scripts as Record<string, string>;
    for (const name of ["validate-events", "rebuild", "check", "create-feature", "test-results"]) {
      expect(scripts[name], name).toBe(`node product-tools/scripts/run-built.mjs ${name}`);
    }
  });

  it("holds in AGENTS.md the agent instructions init writes, between the same delimiters [TEST-191]", async () => {
    const { block, expected } = await fileWithBlock("AGENTS.md");
    expect(block).toBe(expected);
  });

  it("holds in .gitattributes the rules init writes, with its own rule for bin/ outside them [TEST-300]", async () => {
    const { block, outside, expected } = await fileWithBlock(".gitattributes");
    expect(block).toBe(expected);
    expect(outside).toMatch(/^bin\/\* text eol=lf$/m);
    expect(block).not.toContain("bin/");
  });

  it("holds in .gitignore the entries init writes, with its own entries such as node_modules outside them [TEST-307]", async () => {
    const { block, outside, expected } = await fileWithBlock(".gitignore");
    expect(block).toBe(expected);
    expect(outside).toMatch(/^node_modules\/$/m);
    expect(block).not.toContain("node_modules");
  });
});
