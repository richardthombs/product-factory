import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { npm, REPO_ROOT } from "../helpers/npm.js";

declare module "vitest" {
  export interface ProvidedContext {
    /** The package packed from this repository for this test run, as npm would publish it. */
    packedPackage: string;
  }
}

/**
 * Packs the package once for the whole test run, before any test starts: packing
 * rebuilds dist/, so test files must not pack it themselves at the same time.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const folder = await mkdtemp(path.join(os.tmpdir(), "product-factory-pack-"));
  npm(["pack", "--pack-destination", folder, "--silent"], REPO_ROOT);
  const [tarball] = (await readdir(folder)).filter((name) => name.endsWith(".tgz"));
  if (!tarball) {
    throw new Error(`npm pack wrote no package into ${folder}`);
  }
  project.provide("packedPackage", path.join(folder, tarball));
  return () => rm(folder, { recursive: true, force: true });
}
