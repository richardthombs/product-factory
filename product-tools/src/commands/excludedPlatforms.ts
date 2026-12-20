// SPDX-License-Identifier: GPL-3.0-or-later
import { platformNameSchema } from "../schemas/events.js";

/**
 * Checks and tidies a list of platforms a test scenario does not apply to:
 * trims, drops repeats and rejects names that are not platform names.
 */
export function normaliseExcludedPlatforms(platforms: string[]): string[] {
  const tidied = [...new Set(platforms.map((platform) => platform.trim()))];
  const invalid = tidied.filter((platform) => !platformNameSchema.safeParse(platform).success);
  if (invalid.length > 0) {
    throw new Error(
      `Not a platform name: ${invalid.map((platform) => `'${platform}'`).join(", ")}. Use lower-case names such as linux, windows or macos.`,
    );
  }
  return tidied;
}
