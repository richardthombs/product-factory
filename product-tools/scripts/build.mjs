// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the package: compiles the TypeScript sources to JavaScript in dist/,
// copies the JSON Schemas beside them, where the compiled code finds them, and
// builds the review UI into dist/review-ui/, so the package serves it without Vite.
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = path.join(root, "dist");
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(root, "tsconfig.build.json")], { cwd: root, stdio: "inherit" });
cpSync(path.join(root, "product-tools", "schemas"), path.join(dist, "product-tools", "schemas"), { recursive: true });

// Every package whose code ends up in the built UI, so its licence notice can be checked.
const bundled = new Set();
const { build } = await import("vite");
await build({
  configFile: path.join(root, "product-ui", "vite.config.ts"),
  root: path.join(root, "product-ui"),
  logLevel: "warn",
  build: { outDir: path.join(dist, "review-ui"), emptyOutDir: true },
  plugins: [
    {
      name: "record-bundled-packages",
      generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          for (const id of chunk.type === "chunk" ? Object.keys(chunk.modules) : []) {
            const match = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id);
            if (match) {
              bundled.add(match[1].replace("\\", "/"));
            }
          }
        }
      },
    },
  ],
});

// The package includes THIRD_PARTY_NOTICES.md; every bundled package must be credited there.
const notices = readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
const missing = [...bundled].filter((name) => !notices.includes(`\`${name}\``));
if (missing.length > 0) {
  console.error(`THIRD_PARTY_NOTICES.md does not credit these packages, which the review UI bundles: ${missing.join(", ")}`);
  process.exit(1);
}
console.log(`Built the package into ${dist}; the review UI bundles ${[...bundled].sort().join(", ") || "no other packages"}.`);
