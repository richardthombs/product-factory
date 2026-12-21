import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createRequirement } from "../src/commands/createRequirement.js";
import { createTest } from "../src/commands/createTest.js";
import { deprecateAcceptanceCriterion, deprecateRequirement, deprecateTest } from "../src/commands/deprecateEntity.js";
import { deprecateFeature } from "../src/commands/deprecateFeature.js";
import { setCapabilityStatus } from "../src/commands/setCapabilityStatus.js";
import { branchDelta } from "../src/delta/branchDelta.js";
import { renderBranchDeltaDocument } from "../src/delta/renderBranchDelta.js";
import { replayEvents } from "../src/projection/replay.js";
import { projectTestResults, type NodeTestStatus } from "../src/testResults/projectResults.js";
import { readTestEvents } from "../src/testResults/reader.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { runCli, snapshotFiles } from "./helpers/cli.js";
import { createFeatureWithRequirement, createRequirementWithCriteria } from "./helpers/specify.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

type Store = { root: string; eventsRoot: string; modelRoot: string; testEventsDir: string };

/**
 * A temporary store holding:
 * - CAP-001 / FEAT-001 / REQ-001: AC-001 (TEST-001), AC-002 (no test)
 * - CAP-001 / FEAT-001 / REQ-002: AC-003 (TEST-002)
 * - CAP-002 / FEAT-002 / REQ-003: AC-004 (TEST-003)
 * - CAP-002 / FEAT-003 / REQ-004: AC-005 (TEST-004)
 * - CAP-003 / FEAT-004 / REQ-005: AC-006 (TEST-005)
 */
async function createStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "deprecations-"));
  tempDirs.push(root);
  const store = { root, eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model"), testEventsDir: path.join(root, "test-events") };
  mkdirSync(store.testEventsDir);
  const common = folders(store);
  await createProduct({ name: "P", description: "Product.", ...common });
  for (const name of ["C1", "C2", "C3"]) {
    await createCapability({ name, description: `${name}.`, ...common });
  }
  const feature = (capabilityId: string, name: string, criteria: string[]) =>
    createFeatureWithRequirement({ capabilityId, name, description: `${name}.`, requirementDescription: `${name} requirement.`, acceptanceCriterionTexts: criteria, ...common });
  await feature("CAP-001", "F1", ["A1", "A2"]);
  await createRequirementWithCriteria({ featureId: "FEAT-001", description: "F1 second requirement.", acceptanceCriterionTexts: ["A3"], ...common });
  await feature("CAP-002", "F2", ["A4"]);
  await feature("CAP-002", "F3", ["A5"]);
  await feature("CAP-003", "F4", ["A6"]);
  for (const [acceptanceCriterionId, description] of [["AC-001", "S1"], ["AC-003", "S2"], ["AC-004", "S3"], ["AC-005", "S4"], ["AC-006", "S5"]]) {
    await createTest({ acceptanceCriterionId, description, ...common });
  }
  return store;
}

function folders(store: Store) {
  return { eventsRoot: store.eventsRoot, modelRoot: store.modelRoot };
}

/** Writes a finished run on linux in which each listed test has the outcome given. */
function writeRun(store: Store, outcomes: Record<string, "passed" | "failed">): void {
  let sequence = 0;
  const line = (body: Record<string, unknown>) =>
    JSON.stringify({ schema_version: 1, run_id: "run-1", sequence: ++sequence, occurred_at: new Date(Date.UTC(2026, 5, 1, 10, 0, sequence)).toISOString(), ...body });
  const lines = [line({ type: "run_started", commit: "a".repeat(40), branch: "main", dirty: false, source: "local", platform: { os: "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } })];
  for (const [testId, status] of Object.entries(outcomes)) {
    lines.push(line({ type: "test_started", test_id: testId }));
    lines.push(line({ type: "test_finished", test_id: testId, status, duration_ms: 5, ...(status === "failed" ? { message: `${testId} failed` } : {}) }));
  }
  lines.push(line({ type: "run_finished" }));
  writeFileSync(path.join(store.testEventsDir, "run-1.jsonl"), `${lines.join("\n")}\n`, "utf8");
}

async function testStatuses(store: Store): Promise<Map<string, NodeTestStatus>> {
  const validation = await validateEvents(store.eventsRoot);
  expect(validation.errors).toEqual([]);
  const results = projectTestResults({
    read: await readTestEvents(store.testEventsDir),
    state: replayEvents(validation.events),
    productEvents: validation.events,
    repoRoot: store.root,
  });
  return results.testStatuses;
}

/** A node's counts on linux, the only platform the runs record. */
function onLinux(statuses: Map<string, NodeTestStatus>, id: string) {
  const status = statuses.get(id)!;
  const linux = status.platforms.find((platform) => platform.platform === "linux");
  return { coverage: status.coverage, total: linux?.total ?? 0, passed: linux?.passed ?? 0, failed: linux?.failed ?? 0 };
}

async function readModel(store: Store, file: string): Promise<Record<string, unknown>> {
  return YAML.parse(await readFile(path.join(store.modelRoot, file), "utf8")) as Record<string, unknown>;
}

async function eventOf(file: string): Promise<{ type: string; payload: Record<string, unknown> }> {
  return YAML.parse(await readFile(file, "utf8")) as { type: string; payload: Record<string, unknown> };
}

/** Runs a command through its CLI and checks it stopped with the message given and wrote no event file. */
async function expectRefused(store: Store, command: string, args: string[], message: string): Promise<void> {
  const before = await snapshotFiles(store.eventsRoot);
  const run = await runCli(`product-tools/src/cli/${command}.ts`, [...args, "--events-root", store.eventsRoot, "--model-root", store.modelRoot], store.root);
  expect(run.code, `${command} ${args.join(" ")}: ${run.stdout}`).not.toBe(0);
  expect(run.stderr, command).toContain(message);
  expect(await snapshotFiles(store.eventsRoot), command).toEqual(before);
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

describe("deprecate commands", () => {
  it("deprecates a requirement with a reason, and its model file shows it [TEST-323]", async () => {
    const store = await createStore();
    const before = (await snapshotFiles(store.eventsRoot)).size;

    const result = await deprecateRequirement({ requirementId: "REQ-002", reason: "Covered elsewhere.", ...folders(store) });

    expect((await snapshotFiles(store.eventsRoot)).size).toBe(before + 1);
    expect(await eventOf(result.file)).toMatchObject({ type: "RequirementDeprecated", payload: { requirement_id: "REQ-002", reason: "Covered elsewhere." } });
    expect(await readModel(store, "requirements/REQ-002.yaml")).toMatchObject({ deprecated: true, deprecated_reason: "Covered elsewhere." });
  });

  it("deprecates an acceptance criterion with a reason, and its model file shows it [TEST-324]", async () => {
    const store = await createStore();
    const before = (await snapshotFiles(store.eventsRoot)).size;

    const result = await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "No longer wanted.", ...folders(store) });

    expect((await snapshotFiles(store.eventsRoot)).size).toBe(before + 1);
    expect(await eventOf(result.file)).toMatchObject({ type: "AcceptanceCriterionDeprecated", payload: { acceptance_criterion_id: "AC-002", reason: "No longer wanted." } });
    expect(await readModel(store, "acceptance-criteria/AC-002.yaml")).toMatchObject({ deprecated: true, deprecated_reason: "No longer wanted." });
  });

  it("deprecates a test scenario with a reason, and its model file shows it [TEST-325]", async () => {
    const store = await createStore();
    const before = (await snapshotFiles(store.eventsRoot)).size;

    const result = await deprecateTest({ testId: "TEST-002", reason: "Checked by hand now.", ...folders(store) });

    expect((await snapshotFiles(store.eventsRoot)).size).toBe(before + 1);
    expect(await eventOf(result.file)).toMatchObject({ type: "TestDeprecated", payload: { test_id: "TEST-002", reason: "Checked by hand now." } });
    expect(await readModel(store, "tests/TEST-002.yaml")).toMatchObject({ deprecated: true, deprecated_reason: "Checked by hand now." });
  });

  it("stops each command, writing nothing, for an unknown or already deprecated entity [TEST-326]", async () => {
    const store = await createStore();
    await expectRefused(store, "deprecate-requirement", ["--requirement", "REQ-099", "--reason", "Gone."], "REQ-099");
    await expectRefused(store, "deprecate-acceptance-criterion", ["--acceptance-criterion", "AC-099", "--reason", "Gone."], "AC-099");
    await expectRefused(store, "deprecate-test", ["--test", "TEST-099", "--reason", "Gone."], "TEST-099");

    await deprecateRequirement({ requirementId: "REQ-002", reason: "Gone.", ...folders(store) });
    await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "Gone.", ...folders(store) });
    await deprecateTest({ testId: "TEST-001", reason: "Gone.", ...folders(store) });
    await expectRefused(store, "deprecate-requirement", ["--requirement", "REQ-002", "--reason", "Again."], "already deprecated");
    await expectRefused(store, "deprecate-acceptance-criterion", ["--acceptance-criterion", "AC-002", "--reason", "Again."], "already deprecated");
    await expectRefused(store, "deprecate-test", ["--test", "TEST-001", "--reason", "Again."], "already deprecated");
    // Beneath a deprecated requirement, an acceptance criterion is already deprecated too.
    await expectRefused(store, "deprecate-acceptance-criterion", ["--acceptance-criterion", "AC-003", "--reason", "Again."], "already deprecated");
  });
});

describe("deprecated entities and test status", () => {
  it("leaves a deprecated acceptance criterion without tests out of coverage [TEST-327]", async () => {
    const store = await createStore();
    writeRun(store, { "TEST-001": "passed", "TEST-002": "passed" });
    expect(onLinux(await testStatuses(store), "REQ-001").coverage).toBe("partial_coverage");

    await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "No longer wanted.", ...folders(store) });

    const statuses = await testStatuses(store);
    expect(onLinux(statuses, "REQ-001").coverage).toBe("covered");
    expect(onLinux(statuses, "FEAT-001").coverage).toBe("covered");
  });

  it("leaves a deprecated failed test scenario out of every node above it [TEST-328]", async () => {
    const store = await createStore();
    writeRun(store, { "TEST-001": "passed", "TEST-002": "failed", "TEST-003": "passed", "TEST-004": "passed", "TEST-005": "passed" });
    expect(onLinux(await testStatuses(store), "FEAT-001")).toMatchObject({ total: 2, failed: 1 });

    await deprecateTest({ testId: "TEST-002", reason: "Checked by hand now.", ...folders(store) });

    const statuses = await testStatuses(store);
    expect(onLinux(statuses, "AC-003")).toMatchObject({ coverage: "no_tests", total: 0 });
    expect(onLinux(statuses, "REQ-002")).toMatchObject({ coverage: "no_tests", total: 0 });
    expect(onLinux(statuses, "FEAT-001")).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(onLinux(statuses, "CAP-001")).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(onLinux(statuses, "PROD-001")).toMatchObject({ total: 4, passed: 4, failed: 0 });
  });

  it("leaves a deprecated requirement's criteria and tests out of the feature above it [TEST-329]", async () => {
    const store = await createStore();
    writeRun(store, { "TEST-001": "passed", "TEST-002": "failed" });

    await deprecateRequirement({ requirementId: "REQ-002", reason: "Covered elsewhere.", ...folders(store) });

    const statuses = await testStatuses(store);
    // FEAT-001 now holds only REQ-001: AC-001 with TEST-001, and AC-002 without tests.
    expect(onLinux(statuses, "FEAT-001")).toMatchObject({ coverage: "partial_coverage", total: 1, passed: 1, failed: 0 });
    expect(onLinux(statuses, "CAP-001")).toMatchObject({ total: 1, failed: 0 });
  });

  it("lists results for a deprecated scenario in test-results [TEST-330]", async () => {
    const store = await createStore();
    writeRun(store, { "TEST-001": "passed", "TEST-002": "failed" });
    await deprecateTest({ testId: "TEST-002", reason: "Checked by hand now.", ...folders(store) });

    const run = await runCli("product-tools/src/cli/test-results.ts", ["--events-root", store.eventsRoot, "--test-events-dir", store.testEventsDir], store.root);

    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout).toContain("- result for a deprecated scenario: TEST-002 is deprecated (Checked by hand now.); its test code can be removed");
    expect(run.stdout).not.toContain("- failed: TEST-002");
  });

  it("leaves a deprecated feature's tests out of the capability and product above it [TEST-334]", async () => {
    const store = await createStore();
    writeRun(store, { "TEST-001": "passed", "TEST-002": "passed", "TEST-003": "failed", "TEST-004": "passed", "TEST-005": "passed" });
    expect(onLinux(await testStatuses(store), "CAP-002")).toMatchObject({ total: 2, failed: 1 });

    await deprecateFeature({ featureId: "FEAT-002", reason: "Dropped.", ...folders(store) });

    const statuses = await testStatuses(store);
    expect(onLinux(statuses, "CAP-002")).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(onLinux(statuses, "PROD-001")).toMatchObject({ total: 4, passed: 4, failed: 0 });
  });

  it("leaves everything beneath a deprecated capability out of the product [TEST-335]", async () => {
    const store = await createStore();
    writeRun(store, { "TEST-001": "passed", "TEST-002": "passed", "TEST-003": "failed", "TEST-004": "passed", "TEST-005": "passed" });
    expect(onLinux(await testStatuses(store), "PROD-001")).toMatchObject({ total: 5, failed: 1 });

    await setCapabilityStatus({ capabilityId: "CAP-002", status: "deprecated", reason: "Retired.", ...folders(store) });

    const statuses = await testStatuses(store);
    expect(onLinux(statuses, "PROD-001")).toMatchObject({ total: 3, passed: 3, failed: 0 });
  });
});

describe("deprecated entities refuse changes", () => {
  it("stops every command that would add beneath, change or move a deprecated entity [TEST-331]", async () => {
    const store = await createStore();
    await deprecateRequirement({ requirementId: "REQ-002", reason: "Covered elsewhere.", ...folders(store) });
    await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "No longer wanted.", ...folders(store) });
    await deprecateTest({ testId: "TEST-001", reason: "Checked by hand now.", ...folders(store) });

    // The requirement: add a criterion beneath it, change it, move it.
    await expectRefused(store, "create-acceptance-criterion", ["--requirement", "REQ-002", "--text", "Given more, then more."], "is deprecated");
    await expectRefused(store, "change-requirement", ["--requirement", "REQ-002", "--description", "Changed."], "is deprecated");
    await expectRefused(store, "move-requirement", ["--requirement", "REQ-002", "--feature", "FEAT-002"], "is deprecated");
    // The acceptance criterion: add a test scenario beneath it, change it. TEST-358 covers moving one.
    await expectRefused(store, "create-test", ["--acceptance-criterion", "AC-002", "--description", "More."], "is deprecated");
    await expectRefused(store, "change-acceptance-criterion", ["--acceptance-criterion", "AC-002", "--text", "Changed."], "is deprecated");
    // The test scenario: change it. Nothing is added beneath one; TEST-358 covers moving one.
    await expectRefused(store, "change-test", ["--test", "TEST-001", "--description", "Changed."], "is deprecated");
    // Beneath the deprecated requirement, its criterion is deprecated too.
    await expectRefused(store, "change-acceptance-criterion", ["--acceptance-criterion", "AC-003", "--text", "Changed."], "requirement REQ-002 above it is deprecated");
  });
});

describe("moving deprecated entities", () => {
  it("stops move-acceptance-criterion and move-test for a deprecated entity, or a deprecated target [TEST-358]", async () => {
    const store = await createStore();
    await deprecateRequirement({ requirementId: "REQ-002", reason: "Covered elsewhere.", ...folders(store) });
    await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "No longer wanted.", ...folders(store) });
    await deprecateTest({ testId: "TEST-001", reason: "Checked by hand now.", ...folders(store) });

    // A deprecated acceptance criterion and a deprecated test scenario cannot be moved.
    await expectRefused(store, "move-acceptance-criterion", ["--acceptance-criterion", "AC-002", "--requirement", "REQ-003"], "Acceptance criterion AC-002 is deprecated");
    await expectRefused(store, "move-test", ["--test", "TEST-001", "--acceptance-criterion", "AC-004"], "Test scenario TEST-001 is deprecated");
    // Nothing can be moved beneath a deprecated requirement or acceptance criterion.
    await expectRefused(store, "move-acceptance-criterion", ["--acceptance-criterion", "AC-004", "--requirement", "REQ-002"], "Requirement REQ-002 is deprecated");
    await expectRefused(store, "move-test", ["--test", "TEST-003", "--acceptance-criterion", "AC-002"], "Acceptance criterion AC-002 is deprecated");
  });
});

describe("deprecations in branch-delta", () => {
  it("lists each deprecation on a branch with its reason [TEST-333]", async () => {
    const store = await createStore();
    await git(store.root, ["init", "-q", "-b", "main"]);
    await git(store.root, ["config", "user.name", "Test User"]);
    await git(store.root, ["config", "user.email", "test@example.com"]);
    await git(store.root, ["config", "core.autocrlf", "false"]);
    await git(store.root, ["add", "."]);
    await git(store.root, ["commit", "-q", "-m", "Base product"]);
    await git(store.root, ["checkout", "-q", "-b", "feature/deprecate"]);

    await deprecateRequirement({ requirementId: "REQ-002", reason: "Covered elsewhere.", ...folders(store) });
    await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-002", reason: "No longer wanted.", ...folders(store) });
    await deprecateTest({ testId: "TEST-003", reason: "Checked by hand now.", ...folders(store) });

    const report = await branchDelta({ baseBranch: "main", cwd: store.root });

    expect(report.changed_entities.requirements.deprecated).toEqual([{ requirement_id: "REQ-002", reason: "Covered elsewhere." }]);
    expect(report.changed_entities.acceptance_criteria.deprecated).toEqual([{ acceptance_criterion_id: "AC-002", reason: "No longer wanted." }]);
    expect(report.changed_entities.tests.deprecated).toEqual([{ test_id: "TEST-003", reason: "Checked by hand now." }]);
    expect(report.summary).toMatchObject({ requirements_deprecated: 1, acceptance_criteria_deprecated: 1, tests_deprecated: 1 });
    expect(report.change_categories).toContain("deprecate");
    const markdown = renderBranchDeltaDocument(report);
    expect(markdown).toContain("deprecated: Covered elsewhere.");
    expect(markdown).toContain("deprecated: No longer wanted.");
    expect(markdown).toContain("`TEST-003` *(deprecated: Checked by hand now.)*");
  });
});
