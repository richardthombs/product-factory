// SPDX-License-Identifier: LGPL-3.0-or-later
import { existsSync } from "node:fs";
import path from "node:path";

/** The configuration file whose folder is a repository root. */
export const CONFIG_FILE_NAME = "product-factory.config.json";

/** The default name of the product events folder, which also marks a repository root. */
export const DEFAULT_PRODUCT_EVENTS_FOLDER = "product-events";

/**
 * Walks up from a folder, itself included, to the nearest one containing a
 * Product Factory configuration file, a product-events folder or .git. That
 * folder is the repository root, so commands work the same from any subfolder.
 * Returns undefined when no folder up to the file system root qualifies.
 */
export function findRepositoryRoot(startDir: string): string | undefined {
  let current = path.resolve(startDir);
  for (;;) {
    if ([CONFIG_FILE_NAME, DEFAULT_PRODUCT_EVENTS_FOLDER, ".git"].some((marker) => existsSync(path.join(current, marker)))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/**
 * The repository root for an event store: the nearest repository root above the
 * events folder, or, when there is none, the folder containing it. Notifications,
 * hubs and subscribers all identify a repository by this folder.
 */
export function repositoryRootForEvents(eventsRoot: string): string {
  const parent = path.dirname(path.resolve(eventsRoot));
  return findRepositoryRoot(parent) ?? parent;
}
