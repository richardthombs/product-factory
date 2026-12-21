import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectionResponse } from "../../product-ui/src/contract/projectionViewModel.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { validateConfig } from "../src/config/config.js";
import { cleanEnv, runTool, snapshotFiles, startReviewCli } from "./helpers/cli.js";
import { runReporterProject, writeReporterProject } from "./helpers/reporterProject.js";

const DEFAULT_FOLDERS = ["product-events", "product-model", "test-events", "branch-delta"];
const PASSING_TEST = 'it("passes [TEST-001]", () => { expect(1).toBe(1); });\n';
// Spawning commands is slow, especially on Windows.
const SLOW = 180_000;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function tempGitRepository(prefix = "configured-folders-"): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  // On Windows a folder stays in use briefly after a program started in it, such as Vite's helper, is stopped.
  cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, "init", "--quiet", "--initial-branch=main");
  return root;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Records a product and a capability, as of fixed times, so two repositories get identical files. */
async function seedProduct(eventsRoot: string, modelRoot: string): Promise<void> {
  await createProduct({ name: "Sample", description: "A sample product.", eventsRoot, modelRoot, occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ name: "Plan", description: "Plans things.", eventsRoot, modelRoot, occurredAt: "2026-06-01T09:01:00.000Z" });
}

async function projection(url: string): Promise<ProjectionResponse> {
  const response = await fetch(new URL("/api/projection", url));
  return (await response.json()) as ProjectionResponse;
}

async function filesIn(folder: string): Promise<string[]> {
  return existsSync(folder) ? (await readdir(folder, { recursive: true })).map(String) : [];
}

function expectSuccess(run: { code: number; stdout: string; stderr: string }): void {
  expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
}

describe("folder configuration and the repository root", () => {
  it(
    "writes the same files when a command runs from the root or from a nested subfolder [TEST-152]",
    async () => {
      const [fromRoot, fromSubfolder] = [await tempGitRepository(), await tempGitRepository()];
      const nested = path.join(fromSubfolder, "src", "deep");
      await mkdir(nested, { recursive: true });
      for (const root of [fromRoot, fromSubfolder]) {
        await seedProduct(path.join(root, "product-events"), path.join(root, "product-model"));
      }

      const args = ["--name", "Deliver", "--description", "Delivers things.", "--occurred-at", "2026-06-01T09:02:00.000Z"];
      expectSuccess(await runTool("create-capability", args, fromRoot));
      expectSuccess(await runTool("create-capability", args, nested));

      for (const folder of ["product-events", "product-model"]) {
        const expected = await snapshotFiles(path.join(fromRoot, folder));
        expect([...expected.values()].some((content) => content.includes("CAP-002"))).toBe(true);
        expect(await snapshotFiles(path.join(fromSubfolder, folder))).toEqual(expected);
      }
      expect(await readdir(nested)).toEqual([]);
    },
    SLOW,
  );

  it(
    "reads the folders at the repository root when validate-events, rebuild, test-results and the review UI run from a subfolder [TEST-153]",
    async () => {
      const root = await tempGitRepository();
      const nested = path.join(root, "docs", "notes");
      await mkdir(nested, { recursive: true });
      await seedProduct(path.join(root, "product-events"), path.join(root, "product-model"));
      await rm(path.join(root, "product-model"), { recursive: true });
      await writeReporterProject(root, PASSING_TEST);
      expect((await runReporterProject(root)).status).toBe(0);

      const validated = await runTool("validate-events", [], nested);
      expectSuccess(validated);
      expect(validated.stdout).toContain("Validated 2 event file(s)");

      expectSuccess(await runTool("rebuild", [], nested));
      expect(existsSync(path.join(root, "product-model", "product.yaml"))).toBe(true);

      const results = await runTool("test-results", [], nested);
      expectSuccess(results);
      expect(results.stdout).toContain("Test results from 1 run(s)");

      const server = await startReviewCli(nested);
      cleanups.push(server.stop);
      const response = await projection(server.url);
      if (response.status !== "ok") throw new Error(JSON.stringify(response));
      expect(response.projection.capabilities.map((capability) => capability.name)).toEqual(["Plan"]);
      expect(response.projection.testResults.runCount).toBe(1);

      expect(await readdir(nested)).toEqual([]);
    },
    SLOW,
  );

  it(
    "uses product-events, product-model, test-events and branch-delta at the root when there is no configuration file [TEST-154]",
    async () => {
      const root = await tempGitRepository();
      await seedProduct(path.join(root, "product-events"), path.join(root, "product-model"));
      git(root, "add", "--all");
      git(root, "commit", "--quiet", "-m", "product");
      git(root, "checkout", "--quiet", "-b", "feature");

      const feature = await runTool("create-feature", ["--capability", "CAP-001", "--name", "Schedule", "--description", "Schedules things."], root);
      expectSuccess(feature);
      const featureId = /- feature: (FEAT-\d+)/.exec(feature.stdout)![1];
      const requirement = await runTool("create-requirement", ["--feature", featureId, "--description", "The system shall schedule."], root);
      expectSuccess(requirement);
      const requirementId = /- requirement: (REQ-\d+)/.exec(requirement.stdout)![1];
      expectSuccess(await runTool("create-acceptance-criterion", ["--requirement", requirementId, "--text", "Given a plan, when scheduled, then it has a date."], root));
      expectSuccess(await runTool("branch-delta", ["--base", "main"], root));
      await writeReporterProject(root, PASSING_TEST);
      expect((await runReporterProject(root)).status).toBe(0);
      const results = await runTool("test-results", [], root);
      expectSuccess(results);
      expect(results.stdout).toContain("Test results from 1 run(s)");

      expect((await filesIn(path.join(root, "product-events"))).some((file) => file.endsWith("-feature-added.yaml"))).toBe(true);
      expect(existsSync(path.join(root, "product-model", "features"))).toBe(true);
      expect((await filesIn(path.join(root, "test-events"))).some((file) => file.endsWith(".jsonl"))).toBe(true);
      expect(existsSync(path.join(root, "branch-delta", "branch-delta.md"))).toBe(true);
    },
    SLOW,
  );

  it(
    "uses the folders the configuration file names in every command, the review UI and the test reporter [TEST-155]",
    async () => {
      const root = await tempGitRepository();
      await writeFile(
        path.join(root, "product-factory.config.json"),
        JSON.stringify({ folders: { productEvents: "spec/events", productModel: "spec/model", testEvents: "out/test-events", branchDelta: "out/delta" } }),
        "utf8",
      );
      expectSuccess(await runTool("create-product", ["--name", "Sample", "--description", "A sample product."], root));
      expectSuccess(await runTool("create-capability", ["--name", "Plan", "--description", "Plans things."], root));
      git(root, "add", "--all");
      git(root, "commit", "--quiet", "-m", "product");
      git(root, "checkout", "--quiet", "-b", "feature");
      expectSuccess(await runTool("set-capability-status", ["--capability", "CAP-001", "--status", "scoped", "--reason", "Scoped."], root));
      expectSuccess(await runTool("validate-events", [], root));
      expectSuccess(await runTool("rebuild", [], root));
      expectSuccess(await runTool("branch-delta", ["--base", "main"], root));
      expectSuccess(await runTool("reconcile-events", ["--base", "main"], root));

      await writeReporterProject(root, PASSING_TEST, { markRoot: false });
      expect((await runReporterProject(root)).status).toBe(0);
      const results = await runTool("test-results", [], root);
      expectSuccess(results);
      expect(results.stdout).toContain("Test results from 1 run(s)");

      const server = await startReviewCli(root);
      cleanups.push(server.stop);
      const response = await projection(server.url);
      if (response.status !== "ok") throw new Error(JSON.stringify(response));
      expect(response.projection.capabilities.map((capability) => capability.name)).toEqual(["Plan"]);
      expect(response.projection.testResults.runCount).toBe(1);

      expect((await filesIn(path.join(root, "spec", "events"))).filter((file) => file.endsWith(".yaml"))).toHaveLength(3);
      expect(existsSync(path.join(root, "spec", "model", "product.yaml"))).toBe(true);
      expect((await filesIn(path.join(root, "out", "test-events"))).some((file) => file.endsWith(".jsonl"))).toBe(true);
      expect(existsSync(path.join(root, "out", "delta", "branch-delta.md"))).toBe(true);
      for (const folder of DEFAULT_FOLDERS) {
        expect(existsSync(path.join(root, folder)), folder).toBe(false);
      }
    },
    SLOW,
  );

  it(
    "writes test results to PRODUCT_TEST_EVENTS_DIR rather than the configured folder when both are set [TEST-156]",
    async () => {
      const root = await tempGitRepository();
      await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify({ folders: { testEvents: "configured-results" } }), "utf8");
      await writeReporterProject(root, PASSING_TEST, { markRoot: false });

      expect((await runReporterProject(root, { PRODUCT_TEST_EVENTS_DIR: path.join(root, "from-variable") })).status).toBe(0);

      expect((await filesIn(path.join(root, "from-variable"))).some((file) => file.endsWith(".jsonl"))).toBe(true);
      expect(existsSync(path.join(root, "configured-results"))).toBe(false);
    },
    SLOW,
  );

  it(
    "stops with an error naming the file and the problem, and changes nothing, when the configuration is invalid [TEST-157]",
    async () => {
      const cases = [
        { content: "{ not json", problem: "is not valid JSON" },
        { content: JSON.stringify({ folder: { productEvents: "events" } }), problem: "folder: is not a known setting" },
        { content: JSON.stringify({ folders: { productEvents: "../elsewhere" } }), problem: "folders.productEvents: '../elsewhere' is outside the repository" },
      ];
      for (const { content, problem } of cases) {
        const root = await tempGitRepository();
        await seedProduct(path.join(root, "product-events"), path.join(root, "product-model"));
        const configFile = path.join(root, "product-factory.config.json");
        await writeFile(configFile, content, "utf8");
        const before = await snapshotFiles(root);

        const run = await runTool("create-capability", ["--name", "Deliver", "--description", "Delivers things."], root, cleanEnv());

        expect(run.code, problem).not.toBe(0);
        expect(run.stderr).toContain("product-factory.config.json");
        expect(run.stderr).toContain(problem);
        expect(await snapshotFiles(root)).toEqual(before);
        expect(existsSync(path.join(root, "..", "elsewhere"))).toBe(false);
      }
    },
    SLOW,
  );

  it("rejects folders that are absolute, the root itself, the same as another or inside another", () => {
    expect(validateConfig({ folders: { productEvents: "/events" } })).toEqual(["folders.productEvents: '/events' must be relative to the repository root"]);
    expect(validateConfig({ folders: { productModel: "C:\\model" } })).toEqual(["folders.productModel: 'C:\\model' must be relative to the repository root"]);
    expect(validateConfig({ folders: { testEvents: "." } })).toEqual(["folders.testEvents: '.' is the repository root; choose a folder inside it"]);
    expect(validateConfig({ folders: { productModel: "product-events" } })).toEqual(["folders.productModel: 'product-events' is also used for folders.productEvents"]);
    expect(validateConfig({ folders: { productEvents: "spec/events", productModel: "spec" } })).toEqual(["folders.productEvents: must not be inside folders.productModel"]);
    expect(validateConfig({ folders: { productEvents: "spec/events/", productModel: "spec/model", testEvents: "./out" } })).toEqual([]);
  });
});
