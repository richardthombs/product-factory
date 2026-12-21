import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commandHelp } from "../src/cli/args.js";
import { loadSubCommand, SUB_COMMAND_NAMES } from "../src/cli/product-factory.js";
import { EVENT_FORMAT_VERSION } from "../src/schemas/events.js";
import { REPO_ROOT, runTool, snapshotFiles, type CliRun } from "./helpers/cli.js";
// @ts-expect-error The licence script is plain JavaScript without type declarations.
import { importClosure, REPORTER_ENTRY } from "../scripts/licences.mjs";
import { installPackedPackage, type InstalledPackage } from "./helpers/installedPackage.js";

const SLOW = 300_000;
const execFileAsync = promisify(execFile);
let installed: InstalledPackage;
const temporary: string[] = [];

beforeAll(async () => {
  installed = await installPackedPackage();
}, SLOW);

afterAll(async () => {
  await installed?.remove();
  await Promise.all(temporary.map((folder) => rm(folder, { recursive: true, force: true })));
});

async function tempFolder(prefix: string): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporary.push(folder);
  return folder;
}

async function tempGitRepository(prefix: string): Promise<string> {
  const root = await tempFolder(prefix);
  execFileSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: root, stdio: "ignore" });
  return root;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
}

function expectSuccess(run: CliRun, label = ""): void {
  expect(run.code, `${label}\n${run.stdout}\n${run.stderr}`).toBe(0);
}

/** Every file under a folder, with forward slashes, relative to it. */
async function listFiles(folder: string): Promise<string[]> {
  return (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .sort();
}

describe("the packaged product-factory command", () => {
  it("prints exactly the package's version on the first line of --version [TEST-142]", async () => {
    const run = await installed.run(["--version"]);
    expectSuccess(run);
    const installedVersion = JSON.parse(await readFile(path.join(installed.packageRoot, "package.json"), "utf8")).version;
    const ownVersion = JSON.parse(await readFile(path.join(REPO_ROOT, "package.json"), "utf8")).version;
    expect(run.stdout.split("\n")[0]).toBe(installedVersion);
    expect(installedVersion).toBe(ownVersion);
  });

  it(
    "shows the newest event format version in --version, the version new events record [TEST-197]",
    async () => {
      const run = await installed.run(["--version"]);
      expectSuccess(run);
      expect(run.stdout.split("\n")[1]).toBe(`Event format version: ${EVENT_FORMAT_VERSION}`);

      const store = await tempGitRepository("format-version-");
      expectSuccess(await installed.run(["create-product", "--name", "Sample", "--description", "A sample."], store));
      const [eventFile] = (await listFiles(path.join(store, "product-events"))).filter((file) => file.endsWith(".yaml"));
      const event = YAML.parse(await readFile(path.join(store, "product-events", eventFile), "utf8"));
      expect(event.format_version).toBe(EVENT_FORMAT_VERSION);
    },
    SLOW,
  );

  it(
    "runs every sub-command from compiled JavaScript with only the runtime dependencies installed [TEST-143]",
    async () => {
      for (const absent of ["typescript", "tsx", "vite"]) {
        expect(existsSync(path.join(installed.root, "node_modules", absent)), absent).toBe(false);
      }
      for (const name of SUB_COMMAND_NAMES) {
        expectSuccess(await installed.run([name, "--help"]), name);
      }

      const store = await tempGitRepository("compiled-sequence-");
      expectSuccess(await installed.run(["create-product", "--name", "Sample", "--description", "A sample."], store));
      expectSuccess(await installed.run(["create-capability", "--name", "Plan", "--description", "Plans things."], store));
      expectSuccess(await installed.run(["rebuild"], store));
      const validated = await installed.run(["validate-events"], store);
      expectSuccess(validated);
      expect(validated.stdout).toContain("Validated 2 event file(s)");
    },
    SLOW,
  );

  it("declares a JavaScript bin and JavaScript entry points, and needs neither TypeScript nor tsx at runtime [TEST-144]", async () => {
    const manifest = JSON.parse(await readFile(path.join(installed.packageRoot, "package.json"), "utf8"));
    const bins = Object.values(manifest.bin) as string[];
    expect(bins).toEqual(["bin/product-factory.js"]);
    const entryPoints = Object.values(manifest.exports as Record<string, string | { default: string }>).map((target) => (typeof target === "string" ? target : target.default));
    for (const file of [...bins, ...entryPoints.filter((target) => !target.endsWith("package.json"))]) {
      expect(file).toMatch(/\.js$/);
      expect(existsSync(path.join(installed.packageRoot, file)), file).toBe(true);
    }
    const runtime = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies });
    expect(runtime).not.toContain("typescript");
    expect(runtime).not.toContain("tsx");
  });

  it(
    "accepts the same options as this repository's commands [TEST-145]",
    async () => {
      const listed = await installed.run(["--help"]);
      for (const name of SUB_COMMAND_NAMES) {
        expect(listed.stdout).toContain(`  ${name} `);
        const packaged = await installed.run([name, "--help"]);
        expect(packaged.stdout, name).toBe(commandHelp((await loadSubCommand(name))!));
      }
    },
    SLOW,
  );

  it(
    "writes the same events and model as this repository's commands given the same arguments [TEST-146]",
    async () => {
      const steps = [
        ["create-product", "--name", "Sample", "--description", "A sample.", "--occurred-at", "2026-06-01T09:00:00.000Z"],
        ["create-capability", "--name", "Plan", "--description", "Plans things.", "--occurred-at", "2026-06-01T09:01:00.000Z"],
        ["create-feature", "--capability", "CAP-001", "--name", "Write plans", "--description", "Writes plans.", "--occurred-at", "2026-06-01T09:02:00.000Z"],
        ["create-requirement", "--feature", "FEAT-001", "--description", "The system shall keep plans.", "--occurred-at", "2026-06-01T09:02:00.000Z"],
        ["create-acceptance-criterion", "--requirement", "REQ-001", "--text", "Given a plan, when saved, then it is kept.", "--occurred-at", "2026-06-01T09:02:00.000Z"],
        ["set-feature-status", "--feature", "FEAT-001", "--status", "in_delivery", "--reason", "Started.", "--occurred-at", "2026-06-01T09:03:00.000Z"],
      ];
      const packagedStore = await tempGitRepository("packaged-store-");
      const ownStore = await tempGitRepository("own-store-");
      for (const [name, ...args] of steps) {
        expectSuccess(await installed.run([name, ...args], packagedStore), `packaged ${name}`);
        expectSuccess(await runTool(name, args, ownStore), `own ${name}`);
      }
      for (const folder of ["product-events", "product-model"]) {
        const expected = await snapshotFiles(path.join(ownStore, folder));
        expect(expected.size).toBeGreaterThan(0);
        expect(await snapshotFiles(path.join(packagedStore, folder))).toEqual(expected);
      }
    },
    SLOW,
  );

  it(
    "returns the same non-zero exit codes as this repository's commands [TEST-147]",
    async () => {
      // An invalid event store.
      const invalid = await tempGitRepository("invalid-store-");
      await writeFile(path.join(invalid, "README.md"), "x", "utf8");
      expectSuccess(await runTool("create-product", ["--name", "Sample", "--description", "A sample."], invalid));
      await writeFile(path.join(invalid, "product-events", "EVT-20260601-0099-broken.yaml"), "id: [not, valid\n", "utf8");

      // A branch whose event is stale against main.
      const conflict = await tempGitRepository("conflict-");
      const at = (minute: number) => ["--occurred-at", `2026-06-01T09:${String(minute).padStart(2, "0")}:00.000Z`];
      expectSuccess(await runTool("create-product", ["--name", "Sample", "--description", "A sample.", ...at(0)], conflict));
      expectSuccess(await runTool("create-capability", ["--name", "Plan", "--description", "Plans things.", ...at(1)], conflict));
      git(conflict, "add", "--all");
      git(conflict, "commit", "--quiet", "-m", "base");
      git(conflict, "checkout", "--quiet", "-b", "feature");
      // On another day, so its event id differs from main's: the same id on both would be one file to Git.
      expectSuccess(await runTool("set-capability-status", ["--capability", "CAP-001", "--status", "scoped", "--reason", "On the branch.", "--occurred-at", "2026-06-02T09:00:00.000Z"], conflict));
      git(conflict, "add", "--all");
      git(conflict, "commit", "--quiet", "-m", "branch");
      git(conflict, "checkout", "--quiet", "main");
      expectSuccess(await runTool("set-capability-status", ["--capability", "CAP-001", "--status", "shaping", "--reason", "On main.", ...at(2)], conflict));
      git(conflict, "add", "--all");
      git(conflict, "commit", "--quiet", "-m", "main moved on");
      git(conflict, "checkout", "--quiet", "feature");

      const cases: Array<[string, string[], string]> = [
        ["validate-events", [], invalid],
        ["reconcile-events", ["--base", "main"], conflict],
        ["create-capability", ["--name", "Plan", "--description", "Plans.", "--colour", "blue"], invalid],
      ];
      for (const [name, args, cwd] of cases) {
        const own = await runTool(name, args, cwd);
        const packaged = await installed.run([name, ...args], cwd);
        expect(own.code, `${name}: ${own.stdout}${own.stderr}`).not.toBe(0);
        expect(packaged.code, name).toBe(own.code);
      }
    },
    SLOW,
  );

  it(
    "records results in the using repository's test-events folder through the reporter exported at /vitest [TEST-148]",
    async () => {
      const root = installed.root;
      await writeFile(
        path.join(root, "vitest.config.mjs"),
        [
          'import { ProductTestReporter } from "@richardthombs/product-factory/vitest";',
          "export default {",
          // vitest keeps its own cache in node_modules unless told otherwise; only the reporter's writes matter here.
          `  cacheDir: ${JSON.stringify(path.join(root, ".vitest-cache").replaceAll("\\", "/"))},`,
          `  test: { root: ${JSON.stringify(root.replaceAll("\\", "/"))}, include: ["sample.test.mjs"], globals: true, reporters: [new ProductTestReporter()] },`,
          "};",
          "",
        ].join("\n"),
        "utf8",
      );
      await writeFile(path.join(root, "sample.test.mjs"), 'it("passes [TEST-001]", () => { expect(1).toBe(1); });\n', "utf8");
      const before = await listFiles(path.join(root, "node_modules"));

      // This repository's vitest runs the other repository's tests; the reporter comes from the installed package.
      const env = { ...process.env };
      for (const name of ["PRODUCT_TEST_EVENTS_DIR", "VITEST", "VITEST_POOL_ID", "VITEST_WORKER_ID"]) delete env[name];
      await execFileAsync(process.execPath, [path.join(REPO_ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--config", path.join(root, "vitest.config.mjs")], { cwd: root, env });

      const runFiles = (await readdir(path.join(root, "test-events"))).filter((name) => name.endsWith(".jsonl"));
      expect(runFiles).toHaveLength(1);
      const events = (await readFile(path.join(root, "test-events", runFiles[0]), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
      expect(events).toContainEqual(expect.objectContaining({ type: "test_finished", test_id: "TEST-001", status: "passed" }));
      const added = (await listFiles(path.join(root, "node_modules"))).filter((file) => !before.includes(file));
      expect(added).toEqual([]);
    },
    SLOW,
  );

  it("contains no tests, fixtures, TypeScript sources or product folders [TEST-150]", async () => {
    const files = await listFiles(installed.packageRoot);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => /(^|\/)(tests?|fixtures|__tests__)\//.test(file) || /\.test\.[cm]?[jt]sx?$/.test(file))).toEqual([]);
    expect(files.filter((file) => /\.[cm]?tsx?$/.test(file) && !/\.d\.[cm]?ts$/.test(file))).toEqual([]);
    expect(files.filter((file) => /(^|\/)(product-events|product-model|test-events|branch-delta)\//.test(file))).toEqual([]);
  });

  it(
    "stops on an unsupported Node version, naming the supported range, and writes nothing [TEST-151]",
    async () => {
      const store = await tempGitRepository("old-node-");
      const before = await snapshotFiles(store);
      const engines = JSON.parse(await readFile(path.join(installed.packageRoot, "package.json"), "utf8")).engines.node;
      // Make the entry point see an old Node version before it runs.
      const pretendOld = `data:text/javascript,Object.defineProperty(process.versions, "node", { value: "18.0.0" });`;

      const run = await installed.run(["create-product", "--name", "Sample", "--description", "A sample."], store, { nodeOptions: ["--import", pretendOld] });

      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain(`Node.js ${engines}`);
      expect(run.stderr).toContain("18.0.0");
      expect(await snapshotFiles(store)).toEqual(before);
    },
    SLOW,
  );
});

describe("the package's contents and licences", () => {
  it("lists init, review and every other sub-command in --help, and each sub-command's own --help works [TEST-141]", async () => {
    const help = await installed.run(["--help"]);
    expectSuccess(help);
    expect(SUB_COMMAND_NAMES).toEqual(expect.arrayContaining(["init", "check", "review"]));
    for (const name of SUB_COMMAND_NAMES) {
      expect(help.stdout, name).toMatch(new RegExp(`^  ${name} `, "m"));
      const own = await installed.run([name, "--help"]);
      expectSuccess(own, name);
      expect(own.stdout, name).toContain(`Usage: product-factory ${name}`);
    }
  }, SLOW);

  it("contains the compiled code, the built review UI, the JSON Schemas, the init templates and the licence texts [TEST-149]", async () => {
    const files = await listFiles(installed.packageRoot);
    for (const expected of [
      "bin/product-factory.js",
      "dist/product-tools/src/cli/product-factory.js",
      "dist/product-tools/src/init/init.js",
      "dist/review-ui/index.html",
      "dist/product-tools/schemas/product-factory.config.v1.schema.json",
      "dist/product-tools/schemas/test-result-event.v1.schema.json",
      "templates/agent-instructions.md",
      "templates/gitattributes.txt",
      "templates/gitignore.txt",
      "templates/pre-push.sh",
      "templates/github-actions.yml",
      "templates/azure-pipelines.yml",
      "LICENSE",
      "COPYING.LESSER",
      "LICENSE-MIT-0",
    ]) {
      expect(files, expected).toContain(expected);
    }
    expect(files.some((file) => /^dist\/review-ui\/assets\/.+\.js$/.test(file))).toBe(true);
  });

  it("declares and includes each licence, and states it in the files it covers [TEST-185]", async () => {
    const manifest = JSON.parse(await readFile(path.join(installed.packageRoot, "package.json"), "utf8")) as { license: string };
    expect(manifest.license).toBe("GPL-3.0-or-later AND LGPL-3.0-or-later AND MIT-0");
    const text = (file: string) => readFile(path.join(installed.packageRoot, file), "utf8");
    expect(await text("LICENSE")).toContain("GNU GENERAL PUBLIC LICENSE");
    expect(await text("LICENSE")).toContain("Version 3, 29 June 2007");
    expect(await text("COPYING.LESSER")).toContain("GNU LESSER GENERAL PUBLIC LICENSE");
    expect(await text("LICENSE-MIT-0")).toContain("MIT No Attribution");

    // The vitest reporter and every module it imports, compiled.
    const reporterFiles = [...(importClosure(REPORTER_ENTRY) as Set<string>)].map((file) =>
      path.join("dist", path.relative(REPO_ROOT, file)).replace(/\.tsx?$/, ".js").replaceAll("\\", "/"),
    );
    expect(reporterFiles).toContain("dist/product-tools/src/testResults/vitestReporter.js");
    for (const file of reporterFiles) {
      expect(await text(file), file).toMatch(/^\/\/ SPDX-License-Identifier: LGPL-3\.0-or-later\r?\n/);
    }
    for (const file of ["dist/product-tools/schemas/product-factory.config.v1.schema.json", "dist/product-tools/schemas/test-result-event.v1.schema.json"]) {
      expect(await text(file), file).toContain("SPDX-License-Identifier: MIT-0");
    }
    for (const file of (await listFiles(installed.packageRoot)).filter((name) => name.startsWith("templates/"))) {
      expect(await text(file), file).toContain("SPDX-License-Identifier: MIT-0");
    }
  });
});
