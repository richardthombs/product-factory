// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { DELIVERABLE_STATUSES, type DeliverableStatus, type DeliveryEvidence } from "../schemas/events.js";
import { createGitFacts } from "../testResults/gitFacts.js";
import { DEFAULT_EVENTS_ROOT } from "../validation/validateEvents.js";
import { requireDeliverable, type DeliverableResult } from "./deliverables.js";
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
};

export type SetDeliverableStatusResult = DeliverableResult & { status: DeliverableStatus; evidence?: DeliveryEvidence };

/**
 * Sets a deliverable's status, in either direction. Done records the commit as
 * evidence. A criteria deliverable cannot be set to done until the test check
 * that proves its criteria are met is built.
 */
export async function setDeliverableStatus(options: SetDeliverableStatusOptions): Promise<SetDeliverableStatusResult> {
  const status = parseDeliverableStatus(options.status);
  const reason = nonEmpty(options.reason, "reason");
  const eventsRoot = options.eventsRoot ?? DEFAULT_EVENTS_ROOT;
  const { validation, state } = await currentState(eventsRoot, "set deliverable status");
  const deliverable = requireDeliverable(state, options.deliverableId);
  if (deliverable.status === status) {
    throw new Error(`Nothing would change: ${deliverable.id} is already ${DELIVERABLE_STATUS_NAMES[status].label}.`);
  }
  if (status === "done" && deliverable.kind === "criteria") {
    throw new Error(`${deliverable.id} is a criteria deliverable, which cannot be set to done yet: the check that its criteria's tests all pass is not built.`);
  }

  let evidence: DeliveryEvidence | undefined;
  if (status === "done") {
    const commit = options.commit !== undefined ? options.commit : createGitFacts(path.resolve(eventsRoot, "..")).headCommit();
    evidence = commit ? { commit } : {};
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
