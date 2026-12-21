import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { readFile } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers/cli.js";
import { checkCompatibilityFixtures } from "./helpers/compatibility.js";

const FIXTURES = path.join(REPO_ROOT, "compatibility-fixtures");
const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.splice(0).map((folder) => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

describe("compatibility with event stores written by earlier releases", () => {
  it("validates and rebuilds every fixture, including events in the older TestCreated shape, leaving each byte unchanged [TEST-187]", async () => {
    const checked = await checkCompatibilityFixtures(FIXTURES);
    expect(checked).toEqual(expect.arrayContaining(["pre-release", "0.1.0"]));

    // The pre-release fixture holds a test scenario recorded in the older shape, naming its test file and test.
    const old = YAML.parse(await readFile(path.join(FIXTURES, "pre-release", "product-events", "2026", "05", "31", "EVT-20260531-0027-test-created.yaml"), "utf8"));
    expect(old.type).toBe("TestCreated");
    expect(old.payload).toHaveProperty("file_path");
    expect(old.payload).toHaveProperty("test_name");
    expect(old).not.toHaveProperty("format_version");
  });

  it("discovers and checks every store present without a list of them in the test [TEST-200]", async () => {
    const copy = await mkdtemp(path.join(os.tmpdir(), "compatibility-fixtures-"));
    tempDirs.push(copy);
    await cp(FIXTURES, copy, { recursive: true });
    await cp(path.join(FIXTURES, "0.1.0"), path.join(copy, "9.9.9"), { recursive: true });

    const checked = await checkCompatibilityFixtures(copy);

    const present = (await readdir(copy, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    expect(checked).toEqual(present);
    expect(checked).toContain("9.9.9");
  });
});
