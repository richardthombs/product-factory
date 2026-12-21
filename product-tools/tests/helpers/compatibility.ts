import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect } from "vitest";
import { runTool } from "./cli.js";

const execFileAsync = promisify(execFile);

/** Every file under a folder with its bytes, by path relative to it. */
export async function fileBytes(folder: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const full = path.join(entry.parentPath, entry.name);
      result[path.relative(folder, full).replaceAll("\\", "/")] = (await readFile(full)).toString("base64");
    }
  }
  return result;
}

/**
 * Checks every sample store in a compatibility fixtures folder, whatever it is
 * called: copies its product events into a new temporary Git repository, runs the
 * current validate-events and rebuild there, and checks both succeed without
 * changing a byte of the events. Returns the names of the stores it checked.
 */
export async function checkCompatibilityFixtures(fixturesFolder: string): Promise<string[]> {
  const names = (await readdir(fixturesFolder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    const events = path.join(fixturesFolder, name, "product-events");
    expect(existsSync(events), `${name} has no product-events folder`).toBe(true);
    const before = await fileBytes(events);
    expect(Object.keys(before).length, name).toBeGreaterThan(0);

    const repository = await mkdtemp(path.join(os.tmpdir(), `compatibility-${name}-`));
    try {
      await execFileAsync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: repository });
      await cp(events, path.join(repository, "product-events"), { recursive: true });
      const validated = await runTool("validate-events", [], repository);
      expect(validated.code, `${name}: validate-events\n${validated.stdout}${validated.stderr}`).toBe(0);
      const rebuilt = await runTool("rebuild", [], repository);
      expect(rebuilt.code, `${name}: rebuild\n${rebuilt.stdout}${rebuilt.stderr}`).toBe(0);
      expect(existsSync(path.join(repository, "product-model", "product.yaml")), name).toBe(true);
      expect(await fileBytes(path.join(repository, "product-events")), `${name}: the commands changed the events`).toEqual(before);
      expect(await fileBytes(events), `${name}: the fixture changed`).toEqual(before);
    } finally {
      await rm(repository, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
  return names;
}
