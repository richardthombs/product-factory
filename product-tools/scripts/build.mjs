// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the package: compiles the TypeScript sources to JavaScript in dist/,
// copies the JSON Schemas beside them, where the compiled code finds them, and
// builds the review UI into dist/review-ui/, so the package serves it without Vite.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = path.join(root, "dist");
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(root, "tsconfig.build.json")], { cwd: root, stdio: "inherit" });
cpSync(path.join(root, "product-tools", "schemas"), path.join(dist, "product-tools", "schemas"), { recursive: true });

// TypeScript drops a file's first comment when it removes the type-only import it sits on, so put
// each source file's SPDX licence line back at the top of its compiled file wherever it was lost.
const restoreLicenceLines = (folder) => {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const compiled = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      restoreLicenceLines(compiled);
      continue;
    }
    if (!entry.name.endsWith(".js")) {
      continue;
    }
    const relative = path.relative(dist, compiled).replace(/\.js$/, "");
    const source = [".ts", ".tsx"].map((suffix) => path.join(root, relative + suffix)).find((candidate) => existsSync(candidate));
    const licence = source && /^\/\/ SPDX-License-Identifier: .+$/m.exec(readFileSync(source, "utf8").split("\n").slice(0, 3).join("\n"))?.[0];
    const text = readFileSync(compiled, "utf8");
    if (licence && !text.split("\n").slice(0, 3).some((line) => line.startsWith("// SPDX-License-Identifier:"))) {
      writeFileSync(compiled, `${licence}\n${text}`, "utf8");
    }
  }
};
restoreLicenceLines(path.join(dist, "product-tools"));
restoreLicenceLines(path.join(dist, "product-ui"));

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
