import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createFeature } from "../../product-tools/src/commands/createFeature.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { moveRequirement } from "../../product-tools/src/commands/moveRequirement.js";
import { branchDelta } from "../../product-tools/src/delta/branchDelta.js";
import { renderBranchDeltaDocument } from "../../product-tools/src/delta/renderBranchDelta.js";
import { replayEvents } from "../../product-tools/src/projection/replay.js";
import { validateEvents } from "../../product-tools/src/validation/validateEvents.js";
import { buildProjectionViewModel } from "../src/server/buildProjectionViewModel.js";
import { createFeatureWithRequirement } from "../../product-tools/tests/helpers/specify.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("a requirement moved to another feature", () => {
  it("is described as a move from one feature to the other by branch-delta and in the changelog [TEST-262]", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "requirement-move-report-"));
    tempDirs.push(root);
    const common = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
    const feature = (name: string, minute: number) =>
      createFeatureWithRequirement({
        ...common,
        capabilityId: "CAP-001",
        name,
        description: `${name} feature.`,
        requirementDescription: `The system shall do the ${name.toLowerCase()} thing.`,
        acceptanceCriterionTexts: [`Given ${name}, when it runs, then it works.`],
        occurredAt: `2026-06-01T09:0${minute}:00.000Z`,
      });
    await createProduct({ ...common, name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z" });
    await createCapability({ ...common, name: "C", description: "Capability.", occurredAt: "2026-06-01T09:01:00.000Z" });
    await feature("First", 2);
    await feature("Second", 3);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git("init", "--quiet", "--initial-branch=main");
    git("add", "-A");
    git("commit", "--quiet", "-m", "base");
    git("checkout", "--quiet", "-b", "feature");
    const move = await moveRequirement({ ...common, requirementId: "REQ-001", featureId: "FEAT-002", occurredAt: "2026-06-01T09:04:00.000Z" });

    const report = await branchDelta({ baseBranch: "main", eventsRoot: common.eventsRoot, cwd: root });
    expect(report.changed_entities.requirements.moved).toEqual([{ requirement_id: "REQ-001", from_feature_id: "FEAT-001", to_feature_id: "FEAT-002" }]);
    expect(report.summary.requirements_moved).toBe(1);
    expect(report.change_categories).toContain("reshape");
    const document = renderBranchDeltaDocument(report);
    expect(document).toContain("moved from FEAT-001 to FEAT-002");
    expect(document).toContain("requirement REQ-001 moved to FEAT-002");

    const validation = await validateEvents(common.eventsRoot);
    const model = buildProjectionViewModel(replayEvents(validation.events), validation.events);
    const features = model.capabilities[0].features;
    const latest = (changes: { eventId: string; summary: string }[]) => changes.find((change) => change.eventId === move.eventId)?.summary;
    expect(latest(features.find((candidate) => candidate.id === "FEAT-001")!.changes)).toBe("Requirement REQ-001 moved out");
    const target = features.find((candidate) => candidate.id === "FEAT-002")!;
    expect(latest(target.changes)).toBe("Requirement REQ-001 moved in");
    expect(latest(target.requirements.find((candidate) => candidate.id === "REQ-001")!.changes)).toBe("Moved to FEAT-002");
  });
});
