// SPDX-License-Identifier: GPL-3.0-or-later
// Runs a product-factory sub-command with the command built from this checkout,
// the same way another repository runs the package. It builds the package first
// when dist/ is missing or older than anything the build reads, so a command
// never runs code older than the sources it sits beside.
//
//   node product-tools/scripts/run-built.mjs rebuild
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const built = path.join(root, "dist", "product-tools", "src", "cli", "product-factory.js");
const BUILD_INPUTS = [
  "product-tools/src",
  "product-tools/schemas",
  "product-tools/scripts/build.mjs",
  "product-ui/src",
  "product-ui/index.html",
  "product-ui/vite.config.ts",
  "tsconfig.json",
  "tsconfig.build.json",
  "package.json",
  "package-lock.json",
];

/** The latest modification time of a file, or of any file in a folder. */
function newest(target) {
  if (!existsSync(target)) {
    return 0;
  }
  const stats = statSync(target);
  if (!stats.isDirectory()) {
    return stats.mtimeMs;
  }
  return readdirSync(target).reduce((latest, name) => Math.max(latest, newest(path.join(target, name))), 0);
}

/** Whether dist/ is missing or older than anything the build reads. */
export function buildIsStale() {
  if (!existsSync(built)) {
    return true;
  }
  const builtAt = statSync(built).mtimeMs;
  return BUILD_INPUTS.some((input) => newest(path.join(root, input)) > builtAt);
}

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: process.cwd(), stdio: "inherit" });
  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (buildIsStale()) {
    console.error("The built package is missing or older than its sources, so building it first.");
    const status = run([path.join(root, "product-tools", "scripts", "build.mjs")]);
    if (status !== 0) {
      process.exit(status);
    }
  }
  process.exit(run([path.join(root, "bin", "product-factory.js"), ...process.argv.slice(2)]));
}
