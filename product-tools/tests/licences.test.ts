import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers/cli.js";

describe("licence lines", () => {
  it("states LGPL in the reporter and every module it imports, and GPL in every other source file", () => {
    let output = "";
    try {
      output = execFileSync(process.execPath, [path.join(REPO_ROOT, "product-tools", "scripts", "licences.mjs"), "--check"], { encoding: "utf8" });
    } catch (error) {
      output = String((error as { stdout?: string }).stdout ?? error);
    }
    // Run node product-tools/scripts/licences.mjs to correct them.
    expect(output.trim()).toBe("");
  });

  it("states GPL in the product-factory entry point, and keeps it with Unix line endings", () => {
    // Its first line must end without a carriage return, or Linux and macOS cannot run it.
    expect(execFileSync("git", ["check-attr", "eol", "--", "bin/product-factory.js"], { cwd: REPO_ROOT, encoding: "utf8" }).trim()).toBe("bin/product-factory.js: eol: lf");
    expect(readFileSync(path.join(REPO_ROOT, "bin", "product-factory.js"), "utf8").replaceAll("\r\n", "\n")).toMatch(/^#!.*\n\/\/ SPDX-License-Identifier: GPL-3\.0-or-later\n/);
  });
});
