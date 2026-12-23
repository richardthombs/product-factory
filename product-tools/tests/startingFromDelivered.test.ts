import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../src/commands/changeAcceptanceCriterion.js";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { createTest } from "../src/commands/createTest.js";
import { addDeliverableCriterion, createDeliverable, deprecateDeliverable } from "../src/commands/deliverables.js";
import { setDeliverableStatus } from "../src/commands/deliverableStatus.js";
import { deliverWorkPackage } from "../src/commands/deliverWorkPackage.js";
import { createWorkPackage } from "../src/commands/workPackages.js";
import { replayEvents } from "../src/projection/replay.js";
import { validateEvents } from "../src/validation/validateEvents.js";
import { createFeatureWithRequirement } from "./helpers/specify.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

describe("starting points from delivered work", () => {
  it("records, without a base branch, the target of the deliverable delivered last that held the criterion [TEST-467]", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "starting-delivered-"));
    roots.push(root);
    const store = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
    const testEventsDir = path.join(root, "test-events");
    const onLinux = { ...store, testEventsDir, platform: "linux", commit: null };
    await createProduct({ name: "Sample", description: "A product used as test data.", ...store });
    await createCapability({ name: "Plan", description: "Planning.", ...store });
    await createFeatureWithRequirement({
      capabilityId: "CAP-001",
      name: "Plans",
      description: "Keeps plans.",
      requirementDescription: "The system shall keep plans.",
      acceptanceCriterionTexts: ["Given a plan, when saved, then it is kept."],
      ...store,
    });
    await createTest({ acceptanceCriterionId: "AC-001", description: "Save a plan and read it back.", ...store });

    // A passing local run of TEST-001, later than anything recorded so far.
    let runs = 0;
    const passTest = async () => {
      runs += 1;
      const runId = `run-${runs}`;
      const at = (offset: number) => new Date(Date.now() + runs * 60_000 + offset * 1000).toISOString();
      const lines = [
        { type: "run_started", commit: null, branch: "main", dirty: false, source: "local", platform: { os: "linux", arch: "x64", runtime: "node", runtime_version: "24.0.0" } },
        { type: "test_started", test_id: "TEST-001" },
        { type: "test_finished", test_id: "TEST-001", status: "passed", duration_ms: 5 },
        { type: "run_finished" },
      ].map((body, index) => JSON.stringify({ schema_version: 1, run_id: runId, sequence: index + 1, occurred_at: at(index), ...body }));
      await mkdir(testEventsDir, { recursive: true });
      await writeFile(path.join(testEventsDir, `${runId}.jsonl`), `${lines.join("\n")}\n`, "utf8");
    };
    /** A work package with a criteria deliverable holding AC-001, without a base branch. */
    const plan = async (workPackageId: string, deliverableId: string) => {
      await createWorkPackage({ name: `Plans ${workPackageId}`, brief: "Build plans.", ...store });
      await createDeliverable({ workPackageId, kind: "criteria", name: `Criteria ${deliverableId}`, description: "What plans do.", ...store });
      await addDeliverableCriterion({ deliverableId, acceptanceCriterionId: "AC-001", ...store });
    };
    const reword = (text: string) => changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text, ...store, testEventsDir });
    const startingOf = async (deliverableId: string) => {
      const state = replayEvents((await validateEvents(store.eventsRoot)).events);
      return state.deliverables.get(deliverableId)!.criteria[0];
    };

    // WP-001 delivers AC-001 as first worded. With nothing delivered yet, the start is unknown.
    await plan("WP-001", "DEL-001");
    expect((await startingOf("DEL-001")).starting).toEqual({ source: "unknown" });
    await passTest();
    await setDeliverableStatus({ deliverableId: "DEL-001", status: "done", ...onLinux });
    await deliverWorkPackage({ workPackageId: "WP-001", ...onLinux });

    // WP-002 rewords it and delivers that, starting from what WP-001 delivered.
    await reword("Given a plan, when saved, then it is kept with its date.");
    await plan("WP-002", "DEL-002");
    const second = await startingOf("DEL-002");
    expect(second.starting).toEqual({ source: "delivered", deliverableId: "DEL-001", workPackageId: "WP-001", criterion: (await startingOf("DEL-001")).target });
    await passTest();
    await setDeliverableStatus({ deliverableId: "DEL-002", status: "done", ...onLinux });
    await deliverWorkPackage({ workPackageId: "WP-002", ...onLinux });

    // WP-003 is delivered later, but its deliverable holding AC-001 was deprecated, so it delivered nothing for it.
    await plan("WP-003", "DEL-003");
    await createDeliverable({ workPackageId: "WP-003", kind: "task", name: "Docs", description: "Write docs.", doneWhen: "Written.", ...store });
    await deprecateDeliverable({ deliverableId: "DEL-003", reason: "Not needed.", ...store });
    await setDeliverableStatus({ deliverableId: "DEL-004", status: "done", ...onLinux });
    await deliverWorkPackage({ workPackageId: "WP-003", ...onLinux });

    // Reworded again and planned in WP-004: it starts from what DEL-002 delivered, and is to change.
    await reword("Given a plan, when saved, then it is kept with its date and author.");
    await plan("WP-004", "DEL-005");

    expect((await startingOf("DEL-005")).starting).toEqual({ source: "delivered", deliverableId: "DEL-002", workPackageId: "WP-002", criterion: second.target });
    const file = (await readdir(path.join(store.modelRoot, "work-packages"))).find((name) => name.startsWith("WP-004"))!;
    const model = YAML.parse(await readFile(path.join(store.modelRoot, "work-packages", file), "utf8"));
    expect(model.deliverables[0].criteria[0]).toMatchObject({
      acceptance_criterion_id: "AC-001",
      change: "change",
      starting: { source: "delivered", deliverable_id: "DEL-002", work_package_id: "WP-002", criterion: { text: "Given a plan, when saved, then it is kept with its date." } },
    });
    expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
  });
});
