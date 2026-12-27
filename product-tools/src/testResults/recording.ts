// SPDX-License-Identifier: LGPL-3.0-or-later
/**
 * A test implements a product test scenario when its own name contains the
 * scenario's TEST id in square brackets, for example:
 *
 *   it("replays events in timestamp order [TEST-067]", () => { ... });
 *
 * A test may name more than one TEST id. The test never needs to know which
 * acceptance criterion the scenario belongs to; the product model records that.
 */
export const TEST_ID_MARKER = /\[(TEST-[A-Z0-9-]+)\]/g;

export function markedTestIds(testName: string): string[] {
  return [...new Set([...testName.matchAll(TEST_ID_MARKER)].map((match) => match[1]))];
}

/** A whole TEST id, as written in test result events, such as "TEST-067". */
export const TEST_ID_PATTERN = /^TEST-[A-Z0-9-]+$/;