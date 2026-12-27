// SPDX-License-Identifier: GPL-3.0-or-later
// The projection contract is exported from the package's built output, so consumers
// type-check against the same view-model types and schema version the review UI is
// built against. These tests install the packed package into a temporary repository,
// as another repository would, and type-check consumers against "@richardthombs/product-factory/contract".
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers/cli.js";
import { installPackedPackage, type InstalledPackage } from "./helpers/installedPackage.js";

const SLOW = 300_000;
const TSC = path.join(REPO_ROOT, "node_modules", "typescript", "bin", "tsc");

let installed: InstalledPackage;

beforeAll(async () => {
  installed = await installPackedPackage();
}, SLOW);

afterAll(async () => {
  await installed?.remove();
});

/** Type-checks one consumer file with the strict compiler settings a consumer would use. */
function typeCheck(file: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [TSC, "--strict", "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext", "--noEmit", "--skipLibCheck", path.join(installed.root, file)],
      { cwd: installed.root, encoding: "utf8" },
      (error, stdout, stderr) => {
        const text = `${stdout}\n${stderr}`;
        resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, output: text });
      },
    );
  });
}

/** A consumer that imports the projection contract from the package's exports and builds a projection document. */
const CONTRACT_CONSUMER = `
import { PROJECTION_VIEW_MODEL_SCHEMA_VERSION } from "@richardthombs/product-factory/contract";
import type { EntityView, ProjectionViewModel, ProductView } from "@richardthombs/product-factory/contract";

// The schema version is a literal type. A consumer pinned to version 2 stops compiling if a later
// package version ships a different one, so an incompatible bump is reported, not silently accepted.
export const pinnedSchemaVersion: 2 = PROJECTION_VIEW_MODEL_SCHEMA_VERSION;

const product: ProductView = {
  kind: "product",
  id: "PROD-001",
  name: "Consumer's product",
  description: "A product in a consumer repository.",
  revision: null,
  changes: [],
  testStatus: { coverage: "no_tests", neverRun: true, platforms: [] },
};

const entities: EntityView[] = [product];
export const entityKinds: string[] = entities.map((entity) => entity.kind);

export const document: ProjectionViewModel = {
  schemaVersion: PROJECTION_VIEW_MODEL_SCHEMA_VERSION,
  generatedAt: new Date().toISOString(),
  source: { branch: null, eventCount: 1, lastEventId: "EVT-0001", lastOccurredAt: "2026-01-01T00:00:00.000Z" },
  glossary: { capabilityStatuses: {}, featureStatuses: {} },
  product,
  capabilities: [],
  testResults: {
    received: false,
    runCount: 0,
    folder: "test-events",
    unreadableLines: 0,
    orphans: [],
    declaredPlatforms: [],
    recordedPlatforms: [],
    ignoredRunCount: 0,
  },
};
`;

describe("the projection contract exported from the package", () => {
  it(
    "lets a consumer import the projection view-model types and schema version from the package's exports [TEST-539]",
    async () => {
      await writeFile(path.join(installed.root, "contract.ts"), CONTRACT_CONSUMER, "utf8");
      const check = await typeCheck("contract.ts");
      expect(check.code, check.output).toBe(0);

      // The same module works at runtime through the exports map, reporting the same schema version.
      const run = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
        execFile(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import("@richardthombs/product-factory/contract").then((m) => console.log(JSON.stringify({ version: m.PROJECTION_VIEW_MODEL_SCHEMA_VERSION, exports: Object.keys(m).length })));`,
          ],
          { cwd: installed.root, encoding: "utf8" },
          (error, stdout, stderr) => (error && typeof error.code !== "number" ? reject(error) : resolve({ code: error ? Number(error.code) : 0, stdout, stderr })),
        );
      });
      expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
      expect(JSON.parse(run.stdout)).toEqual({ version: 2, exports: expect.any(Number) });
    },
    SLOW,
  );

  it(
    "refuses a consumer document that does not match the contract, instead of silently accepting it [TEST-540]",
    async () => {
      // A document whose entity kind is not one the contract declares.
      await writeFile(
        path.join(installed.root, "wrongKind.ts"),
        `import type { EntityView } from "@richardthombs/product-factory/contract";
export const entities: EntityView[] = [{ kind: "milestone", id: "M-001" }];
`,
        "utf8",
      );
      const wrongKind = await typeCheck("wrongKind.ts");
      expect(wrongKind.code).not.toBe(0);
      expect(wrongKind.output).toMatch(/error TS\d+/);
      // A real mismatch, not a module the consumer cannot find.
      expect(wrongKind.output).not.toContain("TS2307");

      // A consumer pinned to a schema version the package does not ship fails to compile, so a bump is reported.
      await writeFile(
        path.join(installed.root, "wrongVersion.ts"),
        `import { PROJECTION_VIEW_MODEL_SCHEMA_VERSION } from "@richardthombs/product-factory/contract";
export const pinnedToThree: 3 = PROJECTION_VIEW_MODEL_SCHEMA_VERSION;
`,
        "utf8",
      );
      const wrongVersion = await typeCheck("wrongVersion.ts");
      expect(wrongVersion.code).not.toBe(0);
      expect(wrongVersion.output).toMatch(/error TS\d+/);
      expect(wrongVersion.output).not.toContain("TS2307");
    },
    SLOW,
  );

  it(
    "type-checks the document the review server serves against the imported contract's projection view-model type [TEST-541]",
    async () => {
      // A small product store in the consumer repository, served by the installed package's review server.
      const created = await installed.run(["create-product", "--name", "Consumer", "--description", "A product in a consumer repository."], installed.root);
      expect(created.code, `${created.stdout}\n${created.stderr}`).toBe(0);

      const server = await installed.startReview(["--port", "0"], installed.root);
      let servedDocument: unknown;
      try {
        const response = await fetch(new URL("/api/projection", server.url));
        servedDocument = await response.json();
      } finally {
        await server.stop();
      }
      expect(servedDocument).toMatchObject({ status: "ok" });

      // The served document itself becomes a consumer fixture, typed against the imported contract.
      await writeFile(
        path.join(installed.root, "served.ts"),
        `import type { ProjectionResponse } from "@richardthombs/product-factory/contract";
export const served: ProjectionResponse = ${JSON.stringify(servedDocument, null, 2)};
`,
        "utf8",
      );
      const check = await typeCheck("served.ts");
      expect(check.code, check.output).toBe(0);
    },
    SLOW,
  );

  it(
    "lets a consumer without vitest import the recorder export, type-check it and record a run [TEST-PLACEHOLDER-518c]",
    async () => {
      // The consumer repository has no vitest installed: the recorder export must not pull it in.
      expect(existsSync(path.join(installed.root, "node_modules", "vitest"))).toBe(false);

      await writeFile(
        path.join(installed.root, "recorder.ts"),
        `import { TestRunWriter, markedTestIds, resolveTestEventsDir } from "@richardthombs/product-factory/recorder";
import type { FinishTestOptions, GitContext, StartTestRunOptions, TestStatus } from "@richardthombs/product-factory/recorder";

const git: GitContext = { commit: null, branch: null, dirty: false };

export function recordOneRun(): string {
  const options: StartTestRunOptions = { git, framework: "node:test" };
  const writer = TestRunWriter.start(options);
  const outcome: FinishTestOptions = { testId: "TEST-001", status: "passed" as TestStatus, durationMs: 1 };
  writer.testStarted(outcome.testId, "a.test.ts > passes [TEST-001]");
  writer.testFinished(outcome);
  writer.finish(10);
  return writer.runId + ":" + markedTestIds("covers [TEST-002]").join(",") + ":" + (resolveTestEventsDir().length > 0 ? "resolved" : "");
}
`,
        "utf8",
      );
      const check = await typeCheck("recorder.ts");
      expect(check.code, check.output).toBe(0);

      // The same export works at runtime, recording a schema-shaped run without vitest present.
      const eventsDir = await mkdtemp(path.join(os.tmpdir(), "recorder-consumer-"));
      try {
        await writeFile(
          path.join(installed.root, "recorder-run.mjs"),
          `import { TestRunWriter } from "@richardthombs/product-factory/recorder";
const writer = TestRunWriter.start({ framework: "node:test" });
writer.testStarted("TEST-001", "a.test.ts > passes [TEST-001]");
writer.testFinished({ testId: "TEST-001", status: "passed", durationMs: 1 });
writer.finish(10);
console.log(writer.file);
`,
          "utf8",
        );
        const run = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
          execFile(process.execPath, [path.join(installed.root, "recorder-run.mjs")], { cwd: installed.root, env: { ...process.env, PRODUCT_TEST_EVENTS_DIR: eventsDir }, encoding: "utf8" }, (error, stdout, stderr) => (error && typeof error.code !== "number" ? reject(error) : resolve({ code: error ? Number(error.code) : 0, stdout, stderr })));
        });
        expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
        const written = path.join(run.stdout.trim());
        const events = (await readFile(written, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
        expect(events.map((event) => event.type)).toEqual(["run_started", "test_started", "test_finished", "run_finished"]);
        expect(events[0]).toMatchObject({ framework: "node:test" });
      } finally {
        await rm(eventsDir, { recursive: true, force: true });
      }
    },
    SLOW,
  );
});