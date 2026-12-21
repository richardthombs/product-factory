import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeRequirement } from "../src/commands/changeRequirement.js";
import { createAcceptanceCriterion } from "../src/commands/createAcceptanceCriterion.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createFeature } from "../src/commands/createFeature.js";
import { createProduct } from "../src/commands/createProduct.js";
import { reconcileEvents } from "../src/reconciliation/reconcileEvents.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { runTool, snapshotFiles } from "./helpers/cli.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

/** A temporary store with REQ-001, which has AC-001 and AC-002. */
async function store(prefix: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  const common = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  await createProduct({ ...common, name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "C", description: "Capability.", occurredAt: "2026-06-01T09:01:00.000Z" });
  await createFeatureWithRequirement({
    ...common,
    capabilityId: "CAP-001",
    name: "First",
    description: "First feature.",
    requirementDescription: "The system shall do the first thing.",
    acceptanceCriterionTexts: ["Given one, when it runs, then it works.", "Given two, when it runs, then it works."],
    occurredAt: "2026-06-01T09:02:00.000Z",
  });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return { root, ...common, git };
}

async function modelFile(modelRoot: string, folder: string, id: string): Promise<Record<string, unknown>> {
  const name = (await readdir(path.join(modelRoot, folder))).find((file) => file === `${id}.yaml` || file.startsWith(`${id}-`));
  if (!name) throw new Error(`No model file for ${id}`);
  return YAML.parse(await readFile(path.join(modelRoot, folder, name), "utf8"));
}

describe("create-acceptance-criterion", () => {
  it("adds one acceptance criterion with the next id to an existing requirement and rebuilds the model [TEST-310]", async () => {
    const { root, eventsRoot, modelRoot } = await store("add-criterion-");
    const before = (await validateEvents(eventsRoot)).events.length;

    const run = await runTool("create-acceptance-criterion", ["--requirement", "REQ-001", "--text", "Given three, when it runs, then it works."], root);
    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout).toContain("- acceptance criterion: AC-003");

    const { events, errors } = await validateEvents(eventsRoot);
    expect(errors).toEqual([]);
    expect(events).toHaveLength(before + 1);
    const added = events.at(-1)!.event;
    expect(added.type).toBe("AcceptanceCriterionAdded");
    expect(added.payload).toEqual({ acceptance_criterion_id: "AC-003", requirement_id: "REQ-001", text: "Given three, when it runs, then it works." });
    expect((await modelFile(modelRoot, "requirements", "REQ-001")).acceptance_criterion_ids).toEqual(["AC-001", "AC-002", "AC-003"]);
    expect((await modelFile(modelRoot, "acceptance-criteria", "AC-003")).text).toBe("Given three, when it runs, then it works.");
  });

  it("refuses a requirement that does not exist, naming it, and writes nothing [TEST-311]", async () => {
    const { root } = await store("unknown-requirement-");
    const before = await snapshotFiles(root);

    const run = await runTool("create-acceptance-criterion", ["--requirement", "REQ-999", "--text", "Given anything, when it runs, then it works."], root);

    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("REQ-999");
    expect(await snapshotFiles(root)).toEqual(before);
  });

  it("is reported as a conflict when the requirement changed on the base branch first [TEST-312]", async () => {
    const { root, eventsRoot, modelRoot, git } = await store("criterion-conflict-");
    git("init", "--quiet", "--initial-branch=main");
    git("add", "--all");
    git("commit", "--quiet", "-m", "base");

    git("checkout", "--quiet", "-b", "feature");
    // On another day, so its event id cannot be the same as the one main adds.
    await createAcceptanceCriterion({ eventsRoot, modelRoot, requirementId: "REQ-001", text: "Given three, when it runs, then it works.", occurredAt: "2026-06-02T09:00:00.000Z" });
    git("add", "--all");
    git("commit", "--quiet", "-m", "add a criterion");

    git("checkout", "--quiet", "main");
    await changeRequirement({ eventsRoot, modelRoot, requirementId: "REQ-001", description: "The system shall do the first thing well.", occurredAt: "2026-06-01T10:00:00.000Z" });
    git("add", "--all");
    git("commit", "--quiet", "-m", "change the requirement");
    git("checkout", "--quiet", "feature");

    const report = await reconcileEvents({ baseBranch: "main", cwd: root });

    expect(report.status).toBe("conflicts");
    expect(report.conflicting_event_count).toBe(1);
    expect(JSON.stringify(report.conflicts)).toContain("REQ-001");
  });

  it("refuses to add the same text to the same requirement twice", async () => {
    const { eventsRoot, modelRoot } = await store("duplicate-criterion-");
    await expect(createAcceptanceCriterion({ eventsRoot, modelRoot, requirementId: "REQ-001", text: "Given one, when it runs, then it works." })).rejects.toThrow(
      "Acceptance criterion 'AC-001' of 'REQ-001' already has this text",
    );
  });
});
