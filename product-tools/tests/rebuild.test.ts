import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { rebuildModel } from "../src/commands/rebuildModel.js";
import { createSampleEventStore, SAMPLE, SAMPLE_SUMMARY } from "./helpers/sampleEventStore.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("rebuildModel", () => {
  it("validates events and regenerates the product model successfully [TEST-012]", async () => {
    const store = await createSampleEventStore("rebuild-model-sample-");
    const modelRoot = await mkdtemp(path.join(os.tmpdir(), "rebuild-model-"));
    tempDirs.push(store.root, modelRoot);

    const summary = await rebuildModel(store.eventsRoot, modelRoot);

    expect(summary).toEqual(SAMPLE_SUMMARY);
    const product = YAML.parse(await readFile(path.join(modelRoot, "product.yaml"), "utf8"));
    expect(product).toMatchObject({ id: "PROD-001", name: SAMPLE.productName });
    const projectMarkdown = await readFile(path.join(modelRoot, "project.md"), "utf8");
    expect(projectMarkdown).toContain(`### FEAT-001 — ${SAMPLE.feature1}`);
    expect(projectMarkdown).toContain(`**AC-001**: ${SAMPLE.acceptanceCriterion1} \`TEST-001\`, \`TEST-002\`.`);
    expect(await readFile(path.join(modelRoot, "indexes", "traceability-matrix.yaml"), "utf8")).toContain("- TEST-002");
  });

  it("fails without writing a model when the event stream is invalid", async () => {
    const store = await createSampleEventStore("rebuild-model-invalid-");
    const modelRoot = await mkdtemp(path.join(os.tmpdir(), "rebuild-model-invalid-out-"));
    tempDirs.push(store.root, modelRoot);
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(store.eventsRoot, "2026", "06", "01", "EVT-20260601-0033-broken.yaml"), "id: EVT-20260601-0033\ntype: Nonsense\n", "utf8");

    await expect(rebuildModel(store.eventsRoot, modelRoot)).rejects.toThrow();
    await expect(readFile(path.join(modelRoot, "product.yaml"), "utf8")).rejects.toThrow();
  });
});
