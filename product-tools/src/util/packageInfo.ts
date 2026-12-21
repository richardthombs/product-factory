// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type PackageInfo = { name: string; version: string; engines?: { node?: string } };

/** The package.json of Product Factory, found by walking up from this file, in the source tree or in dist. */
export function packageInfo(): PackageInfo {
  let folder = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    try {
      const info = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")) as PackageInfo;
      if (info.name === "@richardthombs/product-factory") {
        return info;
      }
    } catch {
      // No package.json here; keep looking.
    }
    const parent = path.dirname(folder);
    if (parent === folder) {
      throw new Error("Could not find the package.json of @richardthombs/product-factory");
    }
    folder = parent;
  }
}
