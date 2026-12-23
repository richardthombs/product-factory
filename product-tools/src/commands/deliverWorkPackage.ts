// SPDX-License-Identifier: GPL-3.0-or-later
import { checkCriteriaTests, describeTestCheckProblems, repositoryOf } from "../delivery/testCheck.js";
import { deliverablesNotDone, isDelivered, liveDeliverables } from "../domain/workPackages.js";
import type { DeliveryEvidence } from "../schemas/events.js";
import { createGitFacts } from "../testResults/gitFacts.js";
import { DEFAULT_EVENTS_ROOT } from "../validation/validateEvents.js";
import { DELIVERABLE_STATUS_NAMES } from "./deliverableStatus.js";
import { currentState, requireWorkPackage, writeEvent, type WorkPackageWriterOptions } from "./workPackages.js";

export type DeliverWorkPackageOptions = WorkPackageWriterOptions & {
  workPackageId: string;
  /** The commit to record as evidence. Defaults to the current commit of the repository holding the events, or none when it is unknown. */
  commit?: string | null;
  /** The test-events folder the test check reads. Defaults to the configured one. */
  testEventsDir?: string;
  /** This machine's operating system, for leaving out scenarios excluded from it. Defaults to the one running. */
  platform?: string;
};

export type DeliverWorkPackageResult = { workPackageId: string; evidence: DeliveryEvidence; eventId: string; file: string };

/**
 * Records a work package as delivered, on any branch, which locks it and its
 * deliverables. Every deliverable that is not deprecated must be done, and the test check that done
 * needs must still pass for every criterion in its criteria deliverables. The
 * commit and the local runs used are recorded as evidence.
 */
export async function deliverWorkPackage(options: DeliverWorkPackageOptions): Promise<DeliverWorkPackageResult> {
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const { validation, state } = await currentState(eventsRoot, "deliver work package");
  const workPackage = requireWorkPackage(state, options.workPackageId);
  if (isDelivered(state, workPackage.id)) {
    throw new Error(`Nothing would change: ${workPackage.id} is already delivered.`);
  }
  const live = liveDeliverables(state, workPackage.id);
  if (live.length === 0) {
    throw new Error(`${workPackage.id} cannot be delivered: it has no deliverables that are not deprecated.`);
  }
  const notDone = deliverablesNotDone(state, workPackage.id);
  if (notDone.length > 0) {
    throw new Error(
      `${workPackage.id} cannot be delivered until every deliverable is done:\n${notDone.map((deliverable) => `- ${deliverable.id} ${deliverable.name}: ${DELIVERABLE_STATUS_NAMES[deliverable.status].label}`).join("\n")}`,
    );
  }

  // Deprecated deliverables no longer count, so their criteria need not pass.
  const criteria = live.flatMap((deliverable) =>
    deliverable.kind === "criteria" ? deliverable.criteria.map((criterion) => criterion.acceptanceCriterionId) : []);
  const check = await checkCriteriaTests(criteria, { state, events: validation.events, eventsRoot, testEventsDir: options.testEventsDir, platform: options.platform });
  if (check.problems.length > 0) {
    throw new Error(
      `${workPackage.id} cannot be delivered until local test runs show every test scenario under its criteria passing:\n${describeTestCheckProblems(check.problems).map((line) => `- ${line}`).join("\n")}`,
    );
  }

  const commit = options.commit !== undefined ? options.commit : createGitFacts(repositoryOf(eventsRoot)).headCommit();
  const evidence: DeliveryEvidence = { ...(commit ? { commit } : {}), ...(check.runs.length > 0 ? { runs: check.runs } : {}) };
  // It expects the work package and each deliverable as they are, so a change to any of them on another branch is caught.
  const written = await writeEvent(
    options,
    validation.events,
    state,
    [["work_package", workPackage.id], ...workPackage.deliverableIds.map((id) => ["deliverable", id] as ["deliverable", string])],
    { type: "WorkPackageDelivered", payload: { work_package_id: workPackage.id, evidence } },
  );
  return { workPackageId: workPackage.id, evidence, ...written };
}
