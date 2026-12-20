// SPDX-License-Identifier: GPL-3.0-or-later
import type { EntityView, ProjectionViewModel } from "../contract/projectionViewModel.js";
import { StatusBadge } from "./Badges.js";
import { entityStatus, statusDescription } from "./projectionIndex.js";
import { TestStatusPills } from "./TestResults.js";

export type NodeStatusProps = {
  entity: EntityView;
  projection: ProjectionViewModel;
};

/**
 * A node's recorded status, if it has one, followed by its test status and any
 * labels carried up from the tests beneath it. The two are never combined.
 */
export function NodeStatus({ entity, projection }: NodeStatusProps) {
  const status = entityStatus(entity);
  return (
    <span className="pf-node-status">
      {status ? (
        <>
          <StatusBadge status={status} description={statusDescription(entity, projection)} />{" "}
        </>
      ) : null}
      <TestStatusPills testStatus={entity.testStatus} kind={entity.kind} />
    </span>
  );
}
