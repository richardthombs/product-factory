import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { changeCapability } from "../src/commands/changeCapability.js";
import { createCapability } from "../src/commands/createCapability.js";
import { init } from "../src/init/init.js";
import { runCli, snapshotFiles } from "./helpers/cli.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

async function commitAll(root: string, message: string): Promise<void> {
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", message]);
}

/** A temporary repository set up with init, on main, with everything committed. With a product unless asked otherwise. */
async function repository(options: { product?: boolean } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "check-"));
  tempDirs.push(root);
  await git(root, ["init", "-q", "-b", "main"]);
  await git(root, ["config", "user.name", "Test User"]);
  await git(root, ["config", "user.email", "test@example.com"]);
  await git(root, ["config", "core.autocrlf", "false"]);
  await init({
    cwd: root,
    ...(options.product ?? true ? { name: "My product", description: "What it is for.", occurredAt: "2026-07-01T09:00:00.000Z" } : {}),
  });
  if (options.product ?? true) {
    await createCapability({ name: "Plan work", description: "Planning.", occurredAt: "2026-07-01T09:01:00.000Z", ...folders(root) });
  }
  await commitAll(root, "Set up Product Factory");
  return root;
}

function folders(root: string) {
  return { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
}

function runCheck(root: string, base = "main") {
  return runCli("product-tools/src/cli/check.ts", ["--base", base], root);
}

describe("product-factory check", () => {
  it("passes with valid events, an up-to-date committed model and no conflicts [TEST-192]", async () => {
    const root = await repository();
    const run = await runCheck(root);
    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout).toContain("All checks passed against main");
  });

  it(
    "fails naming the check, leaving the model as committed, for an invalid event, a stale model or a conflict [TEST-193]",
    async () => {
      // An invalid event.
      const invalid = await repository();
      await writeFile(path.join(invalid, "product-events", "2026", "07", "01", "EVT-20260701-0003-capability-added.yaml"), "id: EVT-20260701-0003\ntype: CapabilityAdded\n", "utf8");
      await commitAll(invalid, "Broken event");
      const invalidRun = await runCheck(invalid);
      expect(invalidRun.code).not.toBe(0);
      expect(invalidRun.stderr).toContain("Check failed: the product events are not valid.");

      // A committed model that is out of date: the new event is committed, the rebuilt model is not.
      const stale = await repository();
      await createCapability({ name: "Ship work", description: "Shipping.", occurredAt: "2026-07-01T09:02:00.000Z", ...folders(stale) });
      await git(stale, ["add", "product-events"]);
      await git(stale, ["commit", "-q", "-m", "Event without the model"]);
      await git(stale, ["checkout", "--", "product-model"]);
      await git(stale, ["clean", "-q", "-fd", "product-model"]);
      const before = await snapshotFiles(path.join(stale, "product-model"));
      const staleRun = await runCheck(stale);
      expect(staleRun.code).not.toBe(0);
      expect(staleRun.stdout).toContain("Passed: product events are valid.");
      expect(staleRun.stderr).toContain("Check failed: the committed product model is out of date.");
      expect(staleRun.stderr).toContain("product-model/capabilities/CAP-002-ship-work.yaml is not committed");
      expect(await snapshotFiles(path.join(stale, "product-model"))).toEqual(before);

      // A conflict: main and the branch both change the same capability.
      const conflict = await repository();
      await git(conflict, ["checkout", "-q", "-b", "feature/rename"]);
      await changeCapability({ capabilityId: "CAP-001", name: "Plan the work", occurredAt: "2026-07-03T09:00:00.000Z", ...folders(conflict) });
      await commitAll(conflict, "Rename on the branch");
      await git(conflict, ["checkout", "-q", "main"]);
      await changeCapability({ capabilityId: "CAP-001", description: "Planning, changed on main.", occurredAt: "2026-07-02T09:00:00.000Z", ...folders(conflict) });
      await commitAll(conflict, "Change on main");
      await git(conflict, ["checkout", "-q", "feature/rename"]);
      const conflictRun = await runCheck(conflict);
      expect(conflictRun.code).not.toBe(0);
      expect(conflictRun.stdout).toContain("Passed: committed product model is up to date.");
      expect(conflictRun.stderr).toContain("Check failed: the product events conflict with the base branch.");
      expect(conflictRun.stderr).toContain("CAP-001");
    },
    120_000,
  );

  it("passes, saying there is nothing to check yet, in a repository with no product events [TEST-336]", async () => {
    const root = await repository({ product: false });
    const run = await runCheck(root);
    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout).toContain("There are no product events to check yet");
  });
});
