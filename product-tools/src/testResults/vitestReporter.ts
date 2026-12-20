// SPDX-License-Identifier: LGPL-3.0-or-later
import path from "node:path";
import type { Reporter, TestCase, TestModule, TestSpecification, Vitest } from "vitest/node";
import { NOTIFICATION_SCHEMA_VERSION } from "../notifications/messages.js";
import { publishNotification } from "../notifications/publish.js";
import { findRepositoryRoot } from "../util/repositoryRoot.js";
import { TestRunWriter, type StartTestRunOptions } from "./writer.js";

/**
 * A test implements a product test scenario when its own name contains the
 * scenario's TEST id in square brackets, for example:
 *
 *   it("replays events in timestamp order [TEST-067]", () => { ... });
 *
 * A test may name more than one TEST id. The test never needs to know which
 * acceptance criterion the scenario belongs to; the product model records that.
 */
export const TEST_ID_MARKER = /\[(TEST-[A-Z0-9-]+)\]/g;

export function markedTestIds(testName: string): string[] {
  return [...new Set([...testName.matchAll(TEST_ID_MARKER)].map((match) => match[1]))];
}

export type ProductTestReporterOptions = Omit<StartTestRunOptions, "framework">;

/**
 * Vitest reporter that writes test result events for every test marked with a
 * TEST id, to test-events/<run_id>.jsonl at the checkout root. Unmarked tests
 * are ignored. Add it alongside the usual reporters:
 *
 *   reporters: ["default", new ProductTestReporter()]
 */
export class ProductTestReporter implements Reporter {
  private readonly options: ProductTestReporterOptions;
  private root = process.cwd();
  private writer: TestRunWriter | undefined;
  private startedAt = 0;
  private readonly started = new Set<string>();
  private disabled = false;

  constructor(options: ProductTestReporterOptions = {}) {
    this.options = options;
  }

  onInit(vitest: Vitest): void {
    this.root = vitest.config.root;
  }

  onTestRunStart(_specifications: ReadonlyArray<TestSpecification>): void {
    this.started.clear();
    this.startedAt = Date.now();
    try {
      this.writer = TestRunWriter.start({
        cwd: this.root,
        ...this.options,
        framework: "vitest",
      });
    } catch (error) {
      this.writer = undefined;
      if (!this.disabled) {
        this.disabled = true;
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`[product-test-reporter] Not recording test results: ${reason}`);
      }
    }
  }

  onTestCaseReady(testCase: TestCase): void {
    const writer = this.writer;
    if (!writer) {
      return;
    }
    for (const testId of markedTestIds(testCase.name)) {
      writer.testStarted(testId, describeTest(testCase, this.root));
      this.started.add(`${testCase.id}|${testId}`);
    }
  }

  onTestCaseResult(testCase: TestCase): void {
    const writer = this.writer;
    if (!writer) {
      return;
    }
    const testIds = markedTestIds(testCase.name);
    if (testIds.length === 0) {
      return;
    }

    const result = testCase.result();
    if (result.state === "pending") {
      return;
    }
    const diagnostic = testCase.diagnostic();
    const message = result.state === "failed" ? result.errors.map((error) => error.message).join("; ") : undefined;

    for (const testId of testIds) {
      // Every TEST id named by the test gets the same status and duration.
      writer.testFinished({
        testId,
        name: describeTest(testCase, this.root),
        status: result.state,
        durationMs: diagnostic?.duration ?? 0,
        message,
        flaky: diagnostic?.flaky ?? false,
      });
    }
  }

  async onTestRunEnd(_testModules: ReadonlyArray<TestModule>): Promise<void> {
    const writer = this.writer;
    this.writer = undefined;
    if (!writer) {
      return;
    }
    writer.finish(Date.now() - this.startedAt);

    // Tell a running review UI that new results are available. This gives up
    // quietly, within 200 milliseconds, if nothing is listening.
    await publishNotification({
      schema_version: NOTIFICATION_SCHEMA_VERSION,
      type: "test_run_finished",
      repository_root: findRepositoryRoot(this.root) ?? this.root,
      run_id: writer.runId,
    });
  }
}

function describeTest(testCase: TestCase, root: string): string {
  const file = path.relative(root, testCase.module.moduleId).replaceAll("\\", "/");
  return `${file} > ${testCase.fullName}`;
}
