// SPDX-License-Identifier: GPL-3.0-or-later
import { workspaceAt } from "../config/workspace.js";
import { deprecationOf } from "../domain/deprecation.js";
import type { ProductModelState } from "../projection/types.js";
import { writeResultsInvalidated } from "../testResults/writer.js";
import { repositoryRootForEvents } from "../util/repositoryRoot.js";

/** The test scenarios beneath an acceptance criterion that are not deprecated, in id order. */
export function liveTestsOf(state: ProductModelState, acceptanceCriterionId: string): string[] {
  return [...state.tests.values()]
    .filter((test) => test.acceptanceCriterionId === acceptanceCriterionId && !deprecationOf(state, "test", test.id))
    .map((test) => test.id)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/**
 * Makes earlier results of the scenarios stop counting until they run again,
 * by writing a results_invalidated test result event to the test-events folder: the given one,
 * otherwise the configured one of the repository holding the events. Never a
 * product event. Returns the scenarios invalidated, none when there are none.
 */
export function invalidateResults(options: { eventsRoot: string; testEventsDir?: string; testIds: string[]; productEventId: string; at: string }): string[] {
  if (options.testIds.length === 0) {
    return [];
  }
  const eventsDir = options.testEventsDir ?? workspaceAt(repositoryRootForEvents(options.eventsRoot)).testEvents;
  // Recorded at the product event's own time, so results reported after the change count again.
  writeResultsInvalidated({ eventsDir, testIds: options.testIds, productEventId: options.productEventId, now: () => new Date(options.at) });
  return options.testIds;
}
