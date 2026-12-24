import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { renderBlock } from "../src/init/blocks.js";
import { blockSpec, init } from "../src/init/init.js";
import { runCli, snapshotFiles } from "./helpers/cli.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

async function git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args, { cwd });
}

/** An empty temporary folder; a Git repository unless asked otherwise, with line-ending conversion off unless set. */
async function repository(options: { git?: boolean; autocrlf?: "true" | "false" } = {}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "init-"));
  tempDirs.push(root);
  if (options.git ?? true) {
    await git(root, ["init", "-q", "-b", "main"]);
    await git(root, ["config", "user.name", "Test User"]);
    await git(root, ["config", "user.email", "test@example.com"]);
    await git(root, ["config", "core.autocrlf", options.autocrlf ?? "false"]);
  }
  return root;
}

async function runInit(root: string, args: string[] = []) {
  return runCli("product-tools/src/cli/init.ts", args, root);
}

async function read(root: string, file: string): Promise<string> {
  return readFile(path.join(root, file), "utf8");
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

type BlockCase = { file: string; template: string; name: string; style: "html" | "hash"; label: string; comment: (text: string) => string };

const AGENTS: BlockCase = { file: "AGENTS.md", template: "agent-instructions.md", name: "agent-instructions", style: "html", label: "agent instructions", comment: (text) => `<!-- ${text} -->` };
const GITATTRIBUTES: BlockCase = { file: ".gitattributes", template: "gitattributes.txt", name: "line-endings", style: "hash", label: "line-ending rules", comment: (text) => `# ${text}` };
const GITIGNORE: BlockCase = { file: ".gitignore", template: "gitignore.txt", name: "ignore-rules", style: "hash", label: "ignore rules", comment: (text) => `# ${text}` };

const DEFAULT_FOLDERS = { productEvents: "product-events", productModel: "product-model", testEvents: "test-events", branchDelta: "branch-delta", todoEvents: "todo-events", todoList: "TODO.md" };

/** The block init writes for a case, with the default folders, from BEGIN to END. */
async function currentBlock(block: BlockCase, eol = "\n"): Promise<string> {
  return renderBlock(await blockSpec(block, DEFAULT_FOLDERS), eol);
}

/** An older version of a block, as an earlier release would have written it. */
function olderBlock(block: BlockCase, eol: string): string {
  return renderBlock({ name: block.name, style: block.style, version: 0, content: "Older text from an earlier release.\n" }, eol);
}

// The same behaviours hold for each of the three blocks; each test names the scenarios it implements.

async function createsFile(block: BlockCase, expected: string[]): Promise<void> {
  const root = await repository();
  await init({ cwd: root });
  const text = await read(root, block.file);
  const lines = text.split("\n");
  const prefix = `${block.style === "html" ? "<!-- " : "# "}BEGIN product-factory ${block.name} version ${(await blockSpec(block, DEFAULT_FOLDERS)).version} sha256:`;
  expect(lines[0].startsWith(prefix), lines[0]).toBe(true);
  expect(text.trimEnd().split("\n").at(-1)).toBe(block.comment(`END product-factory ${block.name}`));
  for (const part of expected) {
    expect(text).toContain(part);
  }
  expect(text).toContain("SPDX-License-Identifier: MIT-0");
}

async function keepsOwnContent(block: BlockCase, own: string): Promise<void> {
  const root = await repository();
  await writeFile(path.join(root, block.file), own, "utf8");
  await init({ cwd: root });
  const text = await read(root, block.file);
  expect(text.startsWith(own)).toBe(true);
  expect(count(text, `BEGIN product-factory ${block.name}`)).toBe(1);
  // The block takes the file's own line endings.
  expect(text.slice(own.length)).toBe(`\r\n${await currentBlock(block, "\r\n")}`);
}

async function replacesOlderVersion(block: BlockCase, above: string, below: string): Promise<void> {
  const root = await repository();
  await writeFile(path.join(root, block.file), `${above}${olderBlock(block, "\n")}${below}`, "utf8");
  const result = await init({ cwd: root });
  expect(await read(root, block.file)).toBe(`${above}${await currentBlock(block)}${below}`);
  expect(result.changes).toContain(`Updated Product Factory's ${block.label} in ${block.file} from version 0.`);
}

async function refusesBrokenDelimiters(block: BlockCase): Promise<void> {
  const begin = block.comment(`BEGIN product-factory ${block.name} version 1 sha256:0000000000000000`);
  const end = block.comment(`END product-factory ${block.name}`);
  const cases: Array<[string, string]> = [
    [`Before\n${begin}\nText\n`, "the END delimiter is missing"],
    [`${begin}\nOne\n${end}\n${begin}\nTwo\n${end}\n`, "it has 2 BEGIN product-factory"],
    [`${end}\nText\n${begin}\n`, "delimiter comes before its BEGIN delimiter"],
  ];
  for (const [content, problem] of cases) {
    const root = await repository();
    await writeFile(path.join(root, block.file), content, "utf8");
    const before = await snapshotFiles(root);
    const run = await runInit(root);
    expect(run.code, content).not.toBe(0);
    expect(run.stderr, content).toContain(`- ${block.file}: `);
    expect(run.stderr, content).toContain(problem);
    // init changes nothing at all, not even the other files or folders.
    expect(await snapshotFiles(root), content).toEqual(before);
    expect(existsSync(path.join(root, "product-events")), content).toBe(false);
  }
}

async function keepsEditedBlock(block: BlockCase, edit: (text: string) => string): Promise<void> {
  const root = await repository();
  await init({ cwd: root });
  const edited = edit(await read(root, block.file));
  await writeFile(path.join(root, block.file), edited, "utf8");

  const run = await runInit(root);
  expect(run.code, run.stderr).toBe(0);
  expect(run.stderr).toContain(`Product Factory's ${block.label} in ${block.file} were edited by hand, so they were left as they are`);
  expect(await read(root, block.file)).toBe(edited);

  const replaced = await runInit(root, ["--replace-edited-blocks"]);
  expect(replaced.code, replaced.stderr).toBe(0);
  expect(await read(root, block.file)).toBe(await currentBlock(block));
}

describe("init in an existing repository", () => {
  it("creates the folders and adds the ignore rules, leaving existing files as they were [TEST-158]", async () => {
    const root = await repository();
    await writeFile(path.join(root, "README.md"), "# My project\n", "utf8");
    await writeFile(path.join(root, ".gitignore"), "node_modules\n", "utf8");

    await init({ cwd: root });

    expect(existsSync(path.join(root, "product-events"))).toBe(true);
    expect(existsSync(path.join(root, "product-model"))).toBe(true);
    const gitignore = await read(root, ".gitignore");
    expect(gitignore.startsWith("node_modules\n")).toBe(true);
    expect(gitignore).toContain("/test-events/");
    expect(gitignore).toContain("/branch-delta/");
    expect(await read(root, "README.md")).toBe("# My project\n");
  });

  it("creates a .gitignore listing the test events and branch-delta folders [TEST-159]", async () => {
    const root = await repository();
    await init({ cwd: root });
    const gitignore = await read(root, ".gitignore");
    expect(gitignore).toContain("/test-events/");
    expect(gitignore).toContain("/branch-delta/");
  });

  it("changes nothing when run again, and reports that there is nothing to do [TEST-160]", async () => {
    const root = await repository();
    const first = await runInit(root);
    expect(first.code, first.stderr).toBe(0);
    await git(root, ["add", "-A"]);
    await git(root, ["commit", "-q", "-m", "Set up Product Factory"]);

    const second = await runInit(root);

    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).toContain("Nothing to do");
    expect((await git(root, ["status", "--porcelain"])).stdout).toBe("");
    const gitignore = await read(root, ".gitignore");
    expect(count(gitignore, "/test-events/")).toBe(1);
    expect(count(gitignore, "/branch-delta/")).toBe(1);
    expect(count(await read(root, "AGENTS.md"), "BEGIN product-factory agent-instructions")).toBe(1);
  });

  it("records the product when given a name and description [TEST-161]", async () => {
    const root = await repository();

    const result = await init({ cwd: root, name: "My product", description: "What it is for." });

    const events = (await readdir(path.join(root, "product-events"), { recursive: true })).filter((file) => file.endsWith(".yaml"));
    expect(events).toHaveLength(1);
    expect(result.changes.some((change) => change.startsWith("Recorded the product PROD-001"))).toBe(true);
    expect(YAML.parse(await read(root, "product-model/product.yaml"))).toMatchObject({ id: "PROD-001", name: "My product", description: "What it is for." });
  });

  it("refuses to record a second product, changing nothing, while init without a name still completes the setup [TEST-162]", async () => {
    const root = await repository();
    await createProduct({ name: "Existing", description: "Already here.", eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") });
    const before = await snapshotFiles(root);

    const refused = await runInit(root, ["--name", "Another", "--description", "A second one."]);

    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toContain("A product already exists");
    expect(await snapshotFiles(root)).toEqual(before);

    const completed = await runInit(root);
    expect(completed.code, completed.stderr).toBe(0);
    expect(existsSync(path.join(root, "AGENTS.md"))).toBe(true);
    expect(existsSync(path.join(root, ".gitignore"))).toBe(true);
  });

  it("stops in a folder that is not a Git repository, explaining that Product Factory needs Git, and creates nothing [TEST-163]", async () => {
    const root = await repository({ git: false });
    const run = await runInit(root);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("Product Factory needs Git");
    expect(await readdir(root)).toEqual([]);
  });
});

describe("agent instructions in AGENTS.md", () => {
  it("creates AGENTS.md with the instructions between versioned delimiters [TEST-164]", async () => {
    await createsFile(AGENTS, ["## Product Factory", "npx product-factory"]);
  });

  it("adds the instructions once, keeping every byte of existing content and its line endings [TEST-165]", async () => {
    await keepsOwnContent(AGENTS, "# Our agents\r\n\r\nBe kind.\r\n");
  });

  it("replaces only the text between the delimiters of an older version [TEST-166]", async () => {
    await replacesOlderVersion(AGENTS, "# Our agents\n\nAbove.\n\n", "\n## Below\n\nStill ours.\n");
  });

  it("changes nothing and explains incomplete, duplicated or reversed delimiters [TEST-167] [TEST-168]", async () => {
    await refusesBrokenDelimiters(AGENTS);
  });

  it("leaves hand-edited instructions alone, with a warning, unless asked to replace them [TEST-169]", async () => {
    await keepsEditedBlock(AGENTS, (text) => text.replace("### Rules", "### Our rules"));
  });
});

describe("line-ending rules in .gitattributes", () => {
  it("creates .gitattributes with LF rules for the events and model between versioned delimiters [TEST-293]", async () => {
    await createsFile(GITATTRIBUTES, ["/product-events/** text eol=lf", "/product-model/** text eol=lf"]);
  });

  it("adds the rules once, keeping every byte of existing rules and their line endings [TEST-294]", async () => {
    await keepsOwnContent(GITATTRIBUTES, "*.png binary\r\n*.sh text eol=lf\r\n");
  });

  it("replaces only the text between the delimiters of an older version [TEST-295]", async () => {
    await replacesOlderVersion(GITATTRIBUTES, "*.png binary\n", "*.sh text eol=lf\n");
  });

  it("changes nothing and explains incomplete, duplicated or reversed delimiters [TEST-296]", async () => {
    await refusesBrokenDelimiters(GITATTRIBUTES);
  });

  it("leaves hand-edited rules alone, with a warning, unless asked to replace them [TEST-297]", async () => {
    await keepsEditedBlock(GITATTRIBUTES, (text) => text.replace("/product-model/** text eol=lf", "/product-model/** -text"));
  });

  it("names the configured folders for the events and model [TEST-298]", async () => {
    const root = await repository();
    await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify({ folders: { productEvents: "spec/events", productModel: "spec/model" } }), "utf8");
    await init({ cwd: root });
    const text = await read(root, ".gitattributes");
    expect(text).toContain("/spec/events/** text eol=lf");
    expect(text).toContain("/spec/model/** text eol=lf");
    expect(text).not.toContain("/product-events/");
    expect(text).not.toContain("/product-model/");
  });

  it(
    "keeps the events and model byte for byte as the commands wrote them, with no line-ending warning, where core.autocrlf is true [TEST-299]",
    async () => {
      const root = await repository({ autocrlf: "true" });
      await init({ cwd: root, name: "My product", description: "What it is for." });
      const folders = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
      await createCapability({ name: "Plan work", description: "Planning.", ...folders });
      const written = new Map<string, Buffer>();
      for (const folder of ["product-events", "product-model"]) {
        for (const file of await readdir(path.join(root, folder), { recursive: true, withFileTypes: true })) {
          if (file.isFile()) {
            const full = path.join(file.parentPath, file.name);
            written.set(full, await readFile(full));
          }
        }
      }
      expect(written.size).toBeGreaterThan(5);

      const added = await git(root, ["add", "-A"]);
      expect(added.stderr).not.toMatch(/LF will be replaced|CRLF will be replaced/);
      await git(root, ["commit", "-q", "-m", "Product"]);
      await rm(path.join(root, "product-events"), { recursive: true });
      await rm(path.join(root, "product-model"), { recursive: true });
      await git(root, ["checkout", "--", "."]);

      for (const [file, bytes] of written) {
        expect((await readFile(file)).equals(bytes), file).toBe(true);
      }
    },
    60_000,
  );
});

describe("ignore rules in .gitignore", () => {
  it("creates .gitignore ignoring the test events and branch-delta folders between versioned delimiters [TEST-301]", async () => {
    await createsFile(GITIGNORE, ["/test-events/", "/branch-delta/"]);
  });

  it("adds the rules once, keeping every byte of existing rules and their line endings [TEST-302]", async () => {
    await keepsOwnContent(GITIGNORE, "node_modules\r\n");
  });

  it("replaces only the text between the delimiters of an older version [TEST-303]", async () => {
    await replacesOlderVersion(GITIGNORE, "node_modules\n", "dist\n");
  });

  it("changes nothing and explains incomplete, duplicated or reversed delimiters [TEST-304]", async () => {
    await refusesBrokenDelimiters(GITIGNORE);
  });

  it("leaves hand-edited rules alone, with a warning, unless asked to replace them [TEST-305]", async () => {
    await keepsEditedBlock(GITIGNORE, (text) => text.replace("/branch-delta/", "/reports/"));
  });

  it("names the configured test events and branch-delta folders [TEST-306]", async () => {
    const root = await repository();
    await mkdir(path.join(root, "config"), { recursive: true });
    await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify({ folders: { testEvents: "out/test-runs", branchDelta: "out/delta" } }), "utf8");
    await init({ cwd: root });
    const text = await read(root, ".gitignore");
    expect(text).toContain("/out/test-runs/");
    expect(text).toContain("/out/delta/");
    expect(text).not.toContain("/test-events/");
    expect(text).not.toContain("/branch-delta/");
  });
});
