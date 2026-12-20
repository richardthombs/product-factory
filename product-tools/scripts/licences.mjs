// SPDX-License-Identifier: GPL-3.0-or-later
// Which licence each source file states (decision D8 in docs/cap005_implementation_plan.md):
// the vitest reporter, and every module it imports, directly or not, are LGPL-3.0-or-later so
// that any repository can use the reporter; every other source file is GPL-3.0-or-later.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const REPORTER_ENTRY = path.join(REPOSITORY_ROOT, "product-tools", "src", "testResults", "vitestReporter.ts");
export const SOURCE_FOLDERS = ["product-tools/src", "product-ui/src"].map((folder) => path.join(REPOSITORY_ROOT, folder));
export const GPL = "GPL-3.0-or-later";
export const LGPL = "LGPL-3.0-or-later";

/** Every source file a module imports, directly or through others, itself included. Type-only imports count. */
export function importClosure(entry) {
  const seen = new Set();
  const pending = [path.resolve(entry)];
  while (pending.length > 0) {
    const file = pending.pop();
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = path.resolve(path.dirname(file), match[1]).replace(/\.js$/, "");
      const resolved = [".ts", ".tsx", "/index.ts"].map((suffix) => target + suffix).find((candidate) => existsSync(candidate));
      if (resolved) {
        pending.push(resolved);
      }
    }
  }
  return seen;
}

/** Every TypeScript source file in the folders that make up the package. */
export function sourceFiles() {
  const files = [];
  const visit = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (/\.tsx?$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  SOURCE_FOLDERS.forEach(visit);
  return files.sort();
}

/** The licence each source file should state. */
export function expectedLicences() {
  const lgpl = importClosure(REPORTER_ENTRY);
  return new Map(sourceFiles().map((file) => [file, lgpl.has(file) ? LGPL : GPL]));
}

/** The licence a file states in its SPDX line, or undefined. */
export function statedLicence(content) {
  return /^(?:#!.*\n)?\/\/ SPDX-License-Identifier: (\S+)/.exec(content)?.[1];
}

// Run directly to write or correct the SPDX line at the top of every source file,
// or with --check to list the files whose line is missing or wrong and exit 1 if there are any.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes("--check")) {
  const wrong = [...expectedLicences()].filter(([file, licence]) => statedLicence(readFileSync(file, "utf8").replaceAll("\r\n", "\n")) !== licence);
  for (const [file, licence] of wrong) {
    console.log(`${path.relative(REPOSITORY_ROOT, file)} should state ${licence}`);
  }
  process.exitCode = wrong.length > 0 ? 1 : 0;
} else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let changed = 0;
  for (const [file, licence] of expectedLicences()) {
    const content = readFileSync(file, "utf8");
    const line = `// SPDX-License-Identifier: ${licence}`;
    const shebang = content.startsWith("#!") ? content.slice(0, content.indexOf("\n") + 1) : "";
    const rest = content.slice(shebang.length).replace(/^\/\/ SPDX-License-Identifier: \S+\r?\n/, "");
    const updated = `${shebang}${line}\n${rest}`;
    if (updated !== content) {
      (await import("node:fs")).writeFileSync(file, updated, "utf8");
      changed += 1;
    }
  }
  console.log(`Updated the licence line of ${changed} file(s).`);
}
