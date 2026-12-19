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
 * labels carried up from the tests beneath it. A verified feature shows just
 * "Verified", since that already means its test status is Passed.
 */
export function NodeStatus({ entity, projection }: NodeStatusProps) {
  const status = entityStatus(entity);
  const verified = entity.kind === "feature" && entity.verified;
  return (
    <span className="pf-node-status">
      {status ? (
        <>
          <StatusBadge status={status} description={statusDescription(entity, projection)} />{" "}
        </>
      ) : null}
      <TestStatusPills testStatus={entity.testStatus} kind={entity.kind} hideStatus={verified} />
    </span>
  );
}
