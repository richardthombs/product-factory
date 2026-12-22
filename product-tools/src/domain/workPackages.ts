// SPDX-License-Identifier: GPL-3.0-or-later
import { WORK_PACKAGE_SIZES, type WorkPackageSize } from "../schemas/events.js";

/** Whether a value is one of the sizes a work package may have. */
export function isWorkPackageSize(value: string): value is WorkPackageSize {
  return (WORK_PACKAGE_SIZES as readonly string[]).includes(value);
}

/** The message given for a size that is not allowed, listing the sizes that are. */
export function sizeNotAllowedMessage(size: string): string {
  return `Size '${size}' is not allowed. Use one of: ${WORK_PACKAGE_SIZES.join(", ")}.`;
}

/**
 * The loop that making one work package depend on another would create, as the
 * work packages in order from the first back to itself, such as
 * [WP-001, WP-002, WP-003, WP-001]; or null when there would be no loop.
 * dependsOn gives, for each work package, the ones it already depends on.
 */
export function dependencyLoop(
  dependsOn: (workPackageId: string) => Iterable<string>,
  workPackageId: string,
  dependsOnId: string,
): string[] | null {
  if (workPackageId === dependsOnId) {
    return [workPackageId, workPackageId];
  }
  // Search from the new dependency for a way back to the work package that would depend on it.
  const visited = new Set<string>();
  const search = (current: string, trail: string[]): string[] | null => {
    if (current === workPackageId) {
      return trail;
    }
    if (visited.has(current)) {
      return null;
    }
    visited.add(current);
    for (const next of [...dependsOn(current)].sort()) {
      const found = search(next, [...trail, next]);
      if (found) {
        return found;
      }
    }
    return null;
  };
  const path = search(dependsOnId, [workPackageId, dependsOnId]);
  return path;
}

/** A loop of work packages as people read it: WP-001 → WP-002 → WP-001. */
export function describeLoop(loop: string[]): string {
  return loop.join(" → ");
}
