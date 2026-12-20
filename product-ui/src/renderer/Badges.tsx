// SPDX-License-Identifier: GPL-3.0-or-later
import { formatStatusLabel } from "../contract/projectionViewModel.js";
import { Tooltip } from "./Tooltip.js";

export const UNTESTED_DESCRIPTION =
  "No tests are linked to this acceptance criterion yet, so nothing shows that it is met.";

export type StatusBadgeProps = {
  status: string;
  /** Meaning of the status, usually from the projection's glossary. */
  description?: string | null;
};

/** A status pill in sentence case, with a tooltip explaining the status when its meaning is known. */
export function StatusBadge({ status, description }: StatusBadgeProps) {
  const badge = (
    <span className={`pf-badge pf-badge--status pf-badge--status-${status}`}>{formatStatusLabel(status)}</span>
  );
  return description ? <Tooltip content={description}>{badge}</Tooltip> : badge;
}

/** Marks an acceptance criterion that has no linked tests. */
export function UntestedBadge() {
  return (
    <Tooltip content={UNTESTED_DESCRIPTION}>
      <span className="pf-badge pf-badge--untested" data-untested="true">
        No test linked
      </span>
    </Tooltip>
  );
}
