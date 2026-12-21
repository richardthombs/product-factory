import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeCapability } from "../src/commands/changeCapability.js";
import { changeFeature } from "../src/commands/changeFeature.js";
import { changeProduct } from "../src/commands/changeProduct.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { branchDelta } from "../src/delta/branchDelta.js";
import { renderBranchDeltaDocument } from "../src/delta/renderBranchDelta.js";
import { replayEvents } from "../src/projection/replay.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { buildProjectionViewModel } from "../../product-ui/src/server/buildProjectionViewModel.js";
import { runCli, snapshotFiles } from "./helpers/cli.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string };

/** A temporary Git repository holding a product with one capability and one feature, committed on main. */
async function createStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "change-names-"));
  tempDirs.push(root);
  const store = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  await createProduct({ name: "Old product", description: "The old product description.", ...folders(store) });
  await createCapability({ name: "Old capability", description: "The old capability description.", ...folders(store) });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: "Old feature",
    description: "The old feature description.",
    requirementDescription: "The system shall do something.",
    acceptanceCriterionTexts: ["Given something, when it happens, then something else does."],
    ...folders(store),
  });
  await git(root, ["init", "-q", "-b", "main"]);
  await git(root, ["config", "user.name", "Test User"]);
  await git(root, ["config", "user.email", "test@example.com"]);
  await git(root, ["config", "core.autocrlf", "false"]);
  await git(root, ["add", "."]);
  await git(root, ["commit", "-q", "-m", "Base product"]);
  return store;
}

function folders(store: Store) {
  return { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

/** Reads an entity's model file. Its name ends with the entity's current name, so it is found by the ID it starts with. */
async function readModel(store: Store, folder: string, id?: string): Promise<Record<string, unknown>> {
  const file = id === undefined ? path.join(store.modelRoot, folder) : await modelFile(store, folder, id);
  return YAML.parse(await readFile(file, "utf8")) as Record<string, unknown>;
}

async function modelFile(store: Store, folder: string, id: string): Promise<string> {
  const matches = (await readdir(path.join(store.modelRoot, folder))).filter((name) => name.startsWith(`${id}-`));
  expect(matches).toHaveLength(1);
  return path.join(store.modelRoot, folder, matches[0]);
}

async function eventPayload(file: string): Promise<Record<string, unknown>> {
  return (YAML.parse(await readFile(file, "utf8")) as { payload: Record<string, unknown> }).payload;
}

async function eventFileCount(store: Store): Promise<number> {
  return (await snapshotFiles(store.eventsRoot)).size;
}

/** Runs a change command through its CLI and checks it refused, writing no event file. */
async function expectRefused(store: Store, script: string, args: string[], message: string): Promise<void> {
  const before = await snapshotFiles(store.eventsRoot);
  const run = await runCli(script, [...args, "--events-root", store.eventsRoot, "--model-root", store.modelRoot], store.root);
  expect(run.code, run.stdout).not.toBe(0);
  expect(run.stderr).toContain(message);
  expect(await snapshotFiles(store.eventsRoot)).toEqual(before);
}

async function viewModel(store: Store) {
  const validation = await validateEvents(store.eventsRoot);
  return buildProjectionViewModel(replayEvents(validation.events), validation.events);
}

describe("change-product", () => {
  it("records only the values given, and the model and review UI show the latest [TEST-314]", async () => {
    const store = await createStore();

    const named = await changeProduct({ name: "New product", ...folders(store) });
    expect(await eventPayload(named.file)).toEqual({ product_id: "PROD-001", name: "New product" });
    expect(await readModel(store, "product.yaml")).toMatchObject({ name: "New product", description: "The old product description." });

    const described = await changeProduct({ description: "The new product description.", ...folders(store) });
    expect(await eventPayload(described.file)).toEqual({ product_id: "PROD-001", description: "The new product description." });

    const both = await changeProduct({ name: "Newest product", description: "The newest product description.", ...folders(store) });
    expect(await eventPayload(both.file)).toEqual({ product_id: "PROD-001", name: "Newest product", description: "The newest product description." });
    expect(await readModel(store, "product.yaml")).toMatchObject({ name: "Newest product", description: "The newest product description." });
    expect(await eventFileCount(store)).toBe(8);

    const view = await viewModel(store);
    expect(view.product.name).toBe("Newest product");
    expect(view.product.description).toBe("The newest product description.");
    expect(view.product.changes[0]).toMatchObject({ summary: "Name and description changed", detail: "Newest product: The newest product description." });
  });

  it("stops, saying nothing would change, without options or with the current name [TEST-315]", async () => {
    const store = await createStore();
    await expectRefused(store, "product-tools/src/cli/change-product.ts", [], "Nothing would change");
    await expectRefused(store, "product-tools/src/cli/change-product.ts", ["--name", "Old product"], "Nothing would change");
  });

  it("is listed by branch-delta with the new name [TEST-316]", async () => {
    const store = await createStore();
    await git(store.root, ["checkout", "-q", "-b", "feature/rename"]);
    await changeProduct({ name: "Renamed product", ...folders(store) });

    const report = await branchDelta({ baseBranch: "main", cwd: store.root });

    expect(report.changed_entities.product.changed).toEqual([{ product_id: "PROD-001", name: "Renamed product" }]);
    expect(report.summary.product_changed).toBe(1);
    expect(report.change_categories).toContain("refine");
    const markdown = renderBranchDeltaDocument(report);
    expect(markdown).toContain("## PROD-001 — Renamed product (changed)");
    expect(markdown).toContain('Change details: name changed to "Renamed product"');
  });
});

describe("change-capability", () => {
  it("records only the values given, and the model and review UI show the latest [TEST-317]", async () => {
    const store = await createStore();
    const named = await changeCapability({ capabilityId: "CAP-001", name: "New capability", ...folders(store) });
    expect(await eventPayload(named.file)).toEqual({ capability_id: "CAP-001", name: "New capability" });

    const described = await changeCapability({ capabilityId: "CAP-001", description: "The new capability description.", ...folders(store) });
    expect(await eventPayload(described.file)).toEqual({ capability_id: "CAP-001", description: "The new capability description." });

    const both = await changeCapability({ capabilityId: "CAP-001", name: "Newest capability", description: "The newest capability description.", ...folders(store) });
    expect(await eventPayload(both.file)).toEqual({ capability_id: "CAP-001", name: "Newest capability", description: "The newest capability description." });

    expect(await readModel(store, "capabilities", "CAP-001")).toMatchObject({ name: "Newest capability", description: "The newest capability description." });
    expect(await eventFileCount(store)).toBe(8);

    const capability = (await viewModel(store)).capabilities.find((item) => item.id === "CAP-001");
    expect(capability).toMatchObject({ name: "Newest capability", description: "The newest capability description." });
    expect(capability?.changes.slice(0, 3).map((change) => change.summary)).toEqual(["Name and description changed", "Description changed", "Name changed"]);
  });

  it("stops, saying nothing would change, without options or with the current name [TEST-318]", async () => {
    const store = await createStore();
    await expectRefused(store, "product-tools/src/cli/change-capability.ts", ["--capability", "CAP-001"], "Nothing would change");
    await expectRefused(store, "product-tools/src/cli/change-capability.ts", ["--capability", "CAP-001", "--name", "Old capability"], "Nothing would change");
  });

  it("is listed by branch-delta with the new name [TEST-319]", async () => {
    const store = await createStore();
    await git(store.root, ["checkout", "-q", "-b", "feature/rename"]);
    await changeCapability({ capabilityId: "CAP-001", name: "Renamed capability", ...folders(store) });

    const report = await branchDelta({ baseBranch: "main", cwd: store.root });

    expect(report.changed_entities.capabilities.changed).toEqual([{ capability_id: "CAP-001", name: "Renamed capability" }]);
    expect(report.summary.capabilities_changed).toBe(1);
    const markdown = renderBranchDeltaDocument(report);
    expect(markdown).toContain("## CAP-001 — Renamed capability (changed)");
    expect(markdown).toContain('Change details: name changed to "Renamed capability"');
  });

  it("stops with an error naming an unknown capability [TEST-320]", async () => {
    const store = await createStore();
    await expectRefused(store, "product-tools/src/cli/change-capability.ts", ["--capability", "CAP-099", "--name", "Anything"], "CAP-099");
  });
});

describe("change-feature --name", () => {
  it("records the new name and no description, and the model shows it [TEST-321]", async () => {
    const store = await createStore();

    const result = await changeFeature({ featureId: "FEAT-001", name: "New feature", ...folders(store) });

    expect(await eventPayload(result.file)).toEqual({ feature_id: "FEAT-001", name: "New feature" });
    expect(await readModel(store, "features", "FEAT-001")).toMatchObject({ name: "New feature", description: "The old feature description." });
    const feature = (await viewModel(store)).capabilities.flatMap((capability) => capability.features).find((item) => item.id === "FEAT-001");
    expect(feature?.name).toBe("New feature");
    expect(feature?.changes[0]).toMatchObject({ summary: "Name changed", detail: "New feature" });

    await git(store.root, ["add", "."]);
    await git(store.root, ["commit", "-q", "-m", "Rename the feature"]);
    await git(store.root, ["checkout", "-q", "-b", "feature/rename"]);
    await changeFeature({ featureId: "FEAT-001", name: "Renamed feature", ...folders(store) });
    const report = await branchDelta({ baseBranch: "main", cwd: store.root });
    expect(report.changed_entities.features.changed).toEqual([{ feature_id: "FEAT-001", name: "Renamed feature" }]);
    expect(renderBranchDeltaDocument(report)).toContain("### FEAT-001 — Renamed feature (changed)");
  });

  it("stops, saying nothing would change, with neither option or with the current name [TEST-322]", async () => {
    const store = await createStore();
    await expectRefused(store, "product-tools/src/cli/change-feature.ts", ["--feature", "FEAT-001"], "Nothing would change");
    await expectRefused(store, "product-tools/src/cli/change-feature.ts", ["--feature", "FEAT-001", "--name", "Old feature"], "Nothing would change");
  });
});
