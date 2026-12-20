import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inject } from "vitest";
import { cleanEnv, type CliRun } from "./cli.js";
import { npm } from "./npm.js";

export const PACKAGE_NAME = "@richardthombs/product-factory";

export type InstalledPackage = {
  /** A temporary repository with only the packed package and its runtime dependencies installed. */
  root: string;
  /** The installed package's folder in node_modules. */
  packageRoot: string;
  /** Runs product-factory from the installed package in a folder. */
  run: (args: string[], cwd?: string, options?: { nodeOptions?: string[] }) => Promise<CliRun>;
  remove: () => Promise<void>;
};

/** Installs the package packed for this test run into a new temporary repository, as another repository would. */
export async function installPackedPackage(): Promise<InstalledPackage> {
  const root = await mkdtemp(path.join(os.tmpdir(), "installed-package-"));
  execFileSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: root, stdio: "ignore" });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "uses-product-factory", private: true }), "utf8");
  npm(["install", "--no-audit", "--no-fund", "--prefer-offline", inject("packedPackage")], root);
  const packageRoot = path.join(root, "node_modules", ...PACKAGE_NAME.split("/"));
  const bin = path.join(packageRoot, "bin", "product-factory.js");

  const run: InstalledPackage["run"] = (args, cwd = root, options = {}) =>
    new Promise((resolve, reject) => {
      execFile(process.execPath, [...(options.nodeOptions ?? []), bin, ...args], { cwd, env: cleanEnv(), encoding: "utf8" }, (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
      });
    });

  return { root, packageRoot, run, remove: () => rm(root, { recursive: true, force: true }) };
}
