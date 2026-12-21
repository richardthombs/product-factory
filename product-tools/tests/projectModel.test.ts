import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { projectModel } from "../src/projection/projectModel.js";
import { createSampleEventStore, SAMPLE, SAMPLE_SUMMARY } from "./helpers/sampleEventStore.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function sampleStore() {
  const store = await createSampleEventStore("project-model-sample-");
  tempDirs.push(store.root);
  return store;
}

describe("projectModel", () => {
  it("projects an event stream into deterministic YAML files and a project document [TEST-006] [TEST-007]", async () => {
    const { eventsRoot } = await sampleStore();
    const modelRoot = await mkdtemp(path.join(os.tmpdir(), "product-model-"));
    tempDirs.push(modelRoot);

    const summary = await projectModel(eventsRoot, modelRoot);
    expect(summary).toEqual(SAMPLE_SUMMARY);

    const product = YAML.parse(await readFile(path.join(modelRoot, "product.yaml"), "utf8"));
    expect(product).toMatchObject({ id: "PROD-001", name: SAMPLE.productName, capability_ids: ["CAP-001", "CAP-002"] });
    expect(await readFile(path.join(modelRoot, "product.yaml"), "utf8")).toContain("# Generated from /product-events.");

    const projectMarkdown = await readFile(path.join(modelRoot, "project.md"), "utf8");
    expect(projectMarkdown).toContain("<!-- Generated from /product-events. -->");
    expect(projectMarkdown).toContain(`# ${SAMPLE.productName}`);
    expect(projectMarkdown).toContain("- Tests: 3");
    expect(projectMarkdown).toContain(`## CAP-001 — ${SAMPLE.capability1}`);
    expect(projectMarkdown).toContain(`## CAP-002 — ${SAMPLE.capability2}`);
    expect(projectMarkdown).toContain(`### FEAT-001 — ${SAMPLE.feature1}`);
    expect(projectMarkdown).toContain(SAMPLE.feature1Description);
    expect(projectMarkdown).toContain(`**AC-001**: ${SAMPLE.acceptanceCriterion1} \`TEST-001\`, \`TEST-002\`.`);
    expect(projectMarkdown).toContain(`**AC-002**: ${SAMPLE.acceptanceCriterion2}\n`);
    // A feature appears under the capability it was moved to.
    expect(projectMarkdown.indexOf(`### FEAT-002 — ${SAMPLE.feature2}`)).toBeGreaterThan(projectMarkdown.indexOf("## CAP-002"));

    expect((await readdir(path.join(modelRoot, "capabilities"))).sort()).toEqual(["CAP-001-plan-work.yaml", "CAP-002-ship-work.yaml"]);
    expect((await readdir(path.join(modelRoot, "features"))).sort()).toEqual([
      "FEAT-001-write-plans.yaml",
      "FEAT-002-publish-releases.yaml",
      "FEAT-003-retired-idea.yaml",
    ]);
    expect(await readdir(path.join(modelRoot, "requirements"))).toHaveLength(4);
    expect(await readdir(path.join(modelRoot, "acceptance-criteria"))).toHaveLength(5);

    const traceabilityMatrix = await readFile(path.join(modelRoot, "indexes", "traceability-matrix.yaml"), "utf8");
    for (const id of ["capability_id: CAP-002", "feature_id: FEAT-001", "requirement_id: REQ-003", "acceptance_criterion_id: AC-001", "- TEST-001", "- TEST-002"]) {
      expect(traceabilityMatrix).toContain(id);
    }

    const readinessIndex = YAML.parse(await readFile(path.join(modelRoot, "indexes", "readiness.yaml"), "utf8"));
    expect(JSON.stringify(readinessIndex.implementation_ready_features)).toContain("FEAT-001");

    // Tests: a scenario with a description, and an older test with a file path and test name.
    const testsIndex = YAML.parse(await readFile(path.join(modelRoot, "indexes", "tests.yaml"), "utf8"));
    expect(testsIndex.test_count).toBe(3);
    const scenario = YAML.parse(await readFile(path.join(modelRoot, "tests", "TEST-001.yaml"), "utf8"));
    expect(scenario).toMatchObject({ acceptance_criterion_id: "AC-001", description: SAMPLE.test1, revision: 2, last_event_id: "EVT-20260601-0024" });
    expect(scenario).not.toHaveProperty("file_path");
    const legacy = YAML.parse(await readFile(path.join(modelRoot, "tests", "TEST-002.yaml"), "utf8"));
    expect(legacy).toMatchObject({ acceptance_criterion_id: "AC-001", file_path: SAMPLE.legacyTestFile, test_name: SAMPLE.legacyTestName });
    expect(legacy).not.toHaveProperty("description");
    const acceptanceCriterion = YAML.parse(await readFile(path.join(modelRoot, "acceptance-criteria", "AC-001.yaml"), "utf8"));
    expect(acceptanceCriterion.tests).toEqual(["TEST-001", "TEST-002"]);

    // Revisions count every event that affected an entity.
    const feature = YAML.parse(await readFile(path.join(modelRoot, "features", "FEAT-001-write-plans.yaml"), "utf8"));
    expect(feature).toMatchObject({ revision: 6, last_event_id: "EVT-20260601-0026", status: "implementation_ready" });
    const requirement = YAML.parse(await readFile(path.join(modelRoot, "requirements", "REQ-001.yaml"), "utf8"));
    expect(requirement).toMatchObject({ description: SAMPLE.requirement1, revision: 4, last_event_id: "EVT-20260601-0014" });
  });

  it("produces identical output across repeated rebuilds [TEST-008]", async () => {
    const { eventsRoot } = await sampleStore();
    const firstModelRoot = await mkdtemp(path.join(os.tmpdir(), "product-model-first-"));
    const secondModelRoot = await mkdtemp(path.join(os.tmpdir(), "product-model-second-"));
    tempDirs.push(firstModelRoot, secondModelRoot);

    await projectModel(eventsRoot, firstModelRoot);
    await projectModel(eventsRoot, secondModelRoot);

    for (const file of ["indexes/traceability-matrix.yaml", "project.md", "product.yaml", "features/FEAT-001-write-plans.yaml"]) {
      expect(await readFile(path.join(secondModelRoot, file), "utf8"), file).toEqual(await readFile(path.join(firstModelRoot, file), "utf8"));
    }
  });
});
