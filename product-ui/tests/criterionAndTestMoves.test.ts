import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { createTest } from "../../product-tools/src/commands/createTest.js";
import { moveAcceptanceCriterion } from "../../product-tools/src/commands/moveAcceptanceCriterion.js";
import { moveTest } from "../../product-tools/src/commands/moveTest.js";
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

describe("an acceptance criterion and a test scenario moved to other parents", () => {
  it("are described as moves from one parent to the other by branch-delta and in the changelog [TEST-355]", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "criterion-test-move-report-"));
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
    await createTest({ ...common, acceptanceCriterionId: "AC-001", description: "Run the first thing.", occurredAt: "2026-06-01T09:04:00.000Z" });
    await createTest({ ...common, acceptanceCriterionId: "AC-002", description: "Run the second thing.", occurredAt: "2026-06-01T09:05:00.000Z" });
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git("init", "--quiet", "--initial-branch=main");
    git("add", "-A");
    git("commit", "--quiet", "-m", "base");
    git("checkout", "--quiet", "-b", "feature");
    // AC-001 moves from REQ-001 to REQ-002; TEST-002 moves from AC-002 to AC-001.
    const criterionMove = await moveAcceptanceCriterion({ ...common, acceptanceCriterionId: "AC-001", requirementId: "REQ-002", occurredAt: "2026-06-01T09:06:00.000Z" });
    const testMove = await moveTest({ ...common, testId: "TEST-002", acceptanceCriterionId: "AC-001", occurredAt: "2026-06-01T09:07:00.000Z" });

    const report = await branchDelta({ baseBranch: "main", eventsRoot: common.eventsRoot, cwd: root });
    expect(report.changed_entities.acceptance_criteria.moved).toEqual([{ acceptance_criterion_id: "AC-001", from_requirement_id: "REQ-001", to_requirement_id: "REQ-002" }]);
    expect(report.changed_entities.tests.moved).toEqual([{ test_id: "TEST-002", from_acceptance_criterion_id: "AC-002", to_acceptance_criterion_id: "AC-001" }]);
    expect(report.summary).toMatchObject({ acceptance_criteria_moved: 1, tests_moved: 1 });
    expect(report.change_categories).toContain("reshape");
    const document = renderBranchDeltaDocument(report);
    expect(document).toContain("moved from REQ-001 to REQ-002");
    expect(document).toContain("acceptance criterion AC-001 moved to REQ-002");
    expect(document).toContain("test TEST-002 moved to AC-001");
    expect(document).toContain("`TEST-002` *(moved from AC-002)*");

    const validation = await validateEvents(common.eventsRoot);
    const model = buildProjectionViewModel(replayEvents(validation.events), validation.events);
    const requirements = model.capabilities[0].features.flatMap((candidate) => candidate.requirements);
    const criteria = requirements.flatMap((candidate) => candidate.acceptanceCriteria);
    const summaryOf = (changes: { eventId: string; summary: string }[], eventId: string) => changes.find((change) => change.eventId === eventId)?.summary;
    const requirement = (id: string) => requirements.find((candidate) => candidate.id === id)!;
    const criterion = (id: string) => criteria.find((candidate) => candidate.id === id)!;

    expect(summaryOf(requirement("REQ-001").changes, criterionMove.eventId)).toBe("Acceptance criterion AC-001 moved out");
    expect(summaryOf(requirement("REQ-002").changes, criterionMove.eventId)).toBe("Acceptance criterion AC-001 moved in");
    expect(summaryOf(criterion("AC-001").changes, criterionMove.eventId)).toBe("Moved to REQ-002");
    expect(summaryOf(criterion("AC-002").changes, testMove.eventId)).toBe("Test TEST-002 moved out");
    expect(summaryOf(criterion("AC-001").changes, testMove.eventId)).toBe("Test TEST-002 moved in");
    const movedTest = criterion("AC-001").tests.find((candidate) => candidate.id === "TEST-002")!;
    expect(summaryOf(movedTest.changes, testMove.eventId)).toBe("Moved to AC-001");
  });
});
