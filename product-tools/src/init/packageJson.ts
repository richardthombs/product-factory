// SPDX-License-Identifier: GPL-3.0-or-later

/** The prepare script init adds: npm install then turns the pre-push hook on in every clone. */
export const PREPARE_SCRIPT = "git config core.hooksPath .githooks";

export type PackageJsonPlan = {
  /** The new text, when anything changes. */
  text?: string;
  changes: string[];
  notes: string[];
};

/**
 * Pins Product Factory in package.json at an exact version in devDependencies
 * and, when asked, adds the prepare script that turns the hook on. Everything
 * else in the file, including its indentation, line endings and key order, is kept.
 */
export function planPackageJson(existing: string, packageName: string, version: string, options: { prepare: boolean }): PackageJsonPlan {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(existing) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`package.json is not valid JSON, so init cannot pin Product Factory in it: ${(error as Error).message}`);
  }
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
    throw new Error("package.json does not hold a JSON object, so init cannot pin Product Factory in it");
  }

  const changes: string[] = [];
  const notes: string[] = [];
  const devDependencies = asObject(manifest.devDependencies);
  if (devDependencies[packageName] !== version) {
    const previous = devDependencies[packageName];
    manifest.devDependencies = withKey(devDependencies, packageName, version);
    changes.push(
      typeof previous === "string"
        ? `Pinned ${packageName} at ${version} in package.json devDependencies, in place of ${previous}.`
        : `Added ${packageName} ${version} to package.json devDependencies, pinned at this exact version.`,
    );
    notes.push("Run npm install, so the pinned version is installed and recorded in the lock file, then commit package.json and the lock file together.");
  }

  if (options.prepare) {
    const scripts = asObject(manifest.scripts);
    const prepare = scripts.prepare;
    if (prepare === undefined) {
      manifest.scripts = withKey(scripts, "prepare", PREPARE_SCRIPT);
      changes.push(`Added a prepare script to package.json, so npm install turns the pre-push hook on in every clone.`);
    } else if (typeof prepare !== "string" || !prepare.includes(PREPARE_SCRIPT)) {
      notes.push(`package.json already has a prepare script, which init left as it is. Add "${PREPARE_SCRIPT}" to it, so npm install turns the pre-push hook on in every clone.`);
    }
  }

  if (changes.length === 0) {
    return { changes, notes };
  }
  const indent = /^[ \t]*\{\s*?\r?\n([ \t]+)"/.exec(existing)?.[1] ?? "  ";
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const trailing = /\r?\n$/.test(existing) ? eol : "";
  const text = `${JSON.stringify(manifest, null, indent).replace(/\n/g, eol)}${trailing}`;
  return { text, changes, notes };
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The object with a key set, keeping the order of the others, and alphabetical order if they were already in it. */
function withKey(object: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  if (key in object) {
    return { ...object, [key]: value };
  }
  const keys = Object.keys(object);
  const sorted = keys.every((name, index) => index === 0 || keys[index - 1].localeCompare(name) <= 0);
  const entries = [...Object.entries(object), [key, value] as [string, unknown]];
  if (sorted) {
    entries.sort(([a], [b]) => a.localeCompare(b));
  }
  return Object.fromEntries(entries);
}
