// SPDX-License-Identifier: GPL-3.0-or-later
import { checkCriteriaTests, describeTestCheckProblems, repositoryOf } from "../delivery/testCheck.js";
import { DELIVERABLE_STATUSES, type DeliverableStatus, type DeliveryEvidence, type EvidenceRun } from "../schemas/events.js";
import { createGitFacts } from "../testResults/gitFacts.js";
import { DEFAULT_EVENTS_ROOT } from "../validation/validateEvents.js";
import { requireDeliverable, type DeliverableResult } from "./deliverables.js";
import { deliveredMessage, deprecatedMessage, isDelivered } from "../domain/workPackages.js";
import { currentState, nonEmpty, writeEvent, type WorkPackageWriterOptions } from "./workPackages.js";

/** How each status is named to people, and on the command line. */
export const DELIVERABLE_STATUS_NAMES: Record<DeliverableStatus, { label: string; option: string }> = {
  not_started: { label: "not started", option: "not-started" },
  in_progress: { label: "in progress", option: "in-progress" },
  done: { label: "done", option: "done" },
};

/** A status as given on the command line: not-started, in-progress or done, with hyphens or underscores. */
export function parseDeliverableStatus(status: string): DeliverableStatus {
  const normalised = status.trim().replaceAll("-", "_");
  if (!(DELIVERABLE_STATUSES as readonly string[]).includes(normalised)) {
    throw new Error(`Status '${status}' is not allowed. Use one of: ${DELIVERABLE_STATUSES.map((value) => DELIVERABLE_STATUS_NAMES[value].option).join(", ")}.`);
  }
  return normalised as DeliverableStatus;
}

export type SetDeliverableStatusOptions = WorkPackageWriterOptions & {
  deliverableId: string;
  status: string;
  reason?: string;
  /** The commit to record as evidence for done. Defaults to the current commit of the repository holding the events, or none when it is unknown. */
  commit?: string | null;
  /** The test-events folder the done check reads. Defaults to the configured one. */
  testEventsDir?: string;
  /** This machine's operating system, for leaving out scenarios excluded from it. Defaults to the one running. */
  platform?: string;
};

export type SetDeliverableStatusResult = DeliverableResult & { status: DeliverableStatus; evidence?: DeliveryEvidence };

/**
 * Sets a deliverable's status, in either direction. Done records the commit as
 * evidence; for a criteria deliverable it also needs the test results to show
 * every scenario under its criteria passing, and records the runs used.
 */
export async function setDeliverableStatus(options: SetDeliverableStatusOptions): Promise<SetDeliverableStatusResult> {
  const status = parseDeliverableStatus(options.status);
  const reason = nonEmpty(options.reason, "reason");
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const { validation, state } = await currentState(eventsRoot, "set deliverable status");
  const deliverable = requireDeliverable(state, options.deliverableId);
  if (isDelivered(state, deliverable.workPackageId)) {
    throw new Error(deliveredMessage(deliverable.workPackageId));
  }
  if (deliverable.deprecatedReason !== undefined) {
    throw new Error(deprecatedMessage(deliverable));
  }
  if (deliverable.status === status) {
    throw new Error(`Nothing would change: ${deliverable.id} is already ${DELIVERABLE_STATUS_NAMES[status].label}.`);
  }

  let evidence: DeliveryEvidence | undefined;
  if (status === "done") {
    let runs: EvidenceRun[] = [];
    if (deliverable.kind === "criteria") {
      if (deliverable.criteria.length === 0) {
        throw new Error(`${deliverable.id} cannot be done: it has no acceptance criteria. Add them with add-deliverable-criterion.`);
      }
      const check = await checkCriteriaTests(
        deliverable.criteria.map((criterion) => criterion.acceptanceCriterionId),
        { state, events: validation.events, eventsRoot, testEventsDir: options.testEventsDir, platform: options.platform },
      );
      if (check.problems.length > 0) {
        throw new Error(
          `${deliverable.id} cannot be done until local test runs show every test scenario under its criteria passing:\n${describeTestCheckProblems(check.problems).map((line) => `- ${line}`).join("\n")}`,
        );
      }
      runs = check.runs;
    }
    const commit = options.commit !== undefined ? options.commit : createGitFacts(repositoryOf(eventsRoot)).headCommit();
    evidence = { ...(commit ? { commit } : {}), ...(runs.length > 0 ? { runs } : {}) };
  }
  const written = await writeEvent(options, validation.events, state, [["deliverable", deliverable.id]], {
    type: "DeliverableStatusChanged",
    payload: {
      deliverable_id: deliverable.id,
      status,
      ...(reason !== undefined ? { reason } : {}),
      ...(evidence !== undefined ? { evidence } : {}),
    },
  });
  return { deliverableId: deliverable.id, workPackageId: deliverable.workPackageId, status, ...(evidence ? { evidence } : {}), ...written };
}
