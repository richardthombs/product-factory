// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the package: compiles the TypeScript sources to JavaScript in dist/,
// and copies the JSON Schemas beside them, where the compiled code finds them.
import { execFileSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = path.join(root, "dist");
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(root, "tsconfig.build.json")], { cwd: root, stdio: "inherit" });
cpSync(path.join(root, "product-tools", "schemas"), path.join(dist, "product-tools", "schemas"), { recursive: true });
console.log(`Built the package into ${dist}`);
