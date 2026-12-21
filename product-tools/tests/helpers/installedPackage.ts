import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inject } from "vitest";
import { cleanEnv, type CliRun } from "./cli.js";
import { npmAsync } from "./npm.js";

export const PACKAGE_NAME = "@richardthombs/product-factory";

export type InstalledPackage = {
  /** A temporary repository with only the packed package and its runtime dependencies installed. */
  root: string;
  /** The installed package's folder in node_modules. */
  packageRoot: string;
  /** Runs product-factory from the installed package in a folder. */
  run: (args: string[], cwd?: string, options?: { nodeOptions?: string[] }) => Promise<CliRun>;
  /** Starts product-factory review from the installed package; resolves once it prints its address. */
  /** Starts the review server and waits until it has printed everything it prints on starting. */
  startReview: (args: string[], cwd?: string) => Promise<{ url: string; output: string; stop: () => Promise<void> }>;
  remove: () => Promise<void>;
};

/** Installs the package packed for this test run into a new temporary repository, as another repository would. */
export async function installPackedPackage(): Promise<InstalledPackage> {
  const root = await mkdtemp(path.join(os.tmpdir(), "installed-package-"));
  execFileSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: root, stdio: "ignore" });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "uses-product-factory", private: true }), "utf8");
  await npmAsync(["install", "--no-audit", "--no-fund", "--prefer-offline", inject("packedPackage")], root);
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

  const startReview: InstalledPackage["startReview"] = (args, cwd = root) => {
    const child = spawn(process.execPath, [bin, "review", ...args], { cwd, env: cleanEnv() });
    const stop = () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        child.once("exit", () => resolve());
        child.kill();
      });
    return new Promise((resolve, reject) => {
      let output = "";
      const onData = (chunk: Buffer) => {
        output += String(chunk);
        const match = /review UI running at (http:\/\/\S+)/.exec(output);
        if (match && output.includes("Press Ctrl+C")) {
          child.stdout.off("data", onData);
          resolve({ url: match[1], output, stop });
        }
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", (chunk) => (output += String(chunk)));
      child.once("exit", (code) => reject(new Error(`product-factory review stopped with code ${code}:\n${output}`)));
    });
  };

  return { root, packageRoot, run, startReview, remove: () => rm(root, { recursive: true, force: true }) };
}
