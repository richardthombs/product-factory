// SPDX-License-Identifier: GPL-3.0-or-later
// Public entry point of the reusable review UI renderer.
// Everything exported here depends only on React and the projection view model contract.
export * from "../contract/projectionViewModel.js";
export { StatusBadge, UNTESTED_DESCRIPTION, UntestedBadge, type StatusBadgeProps } from "./Badges.js";
export { EntityDetails, type DetailsFilter, type EntityDetailsProps } from "./EntityDetails.js";
export { ModelTree, type ModelTreeProps } from "./ModelTree.js";
export { ProductModelView, type ProductModelViewProps, type ReviewView } from "./ProductModelView.js";
export { WorkPackagesView, workPackagesInOrder, type WorkPackagesViewProps } from "./WorkPackagesView.js";
export { changedEntityCount, DELTA_CHANGE_LABELS, DeltaView, type DeltaViewProps } from "./DeltaView.js";
export {
  CRITERION_CHANGE_LABELS,
  DELIVERABLE_KIND_LABELS,
  deliverableProgress,
  LockedMark,
  OutOfDateBadge,
  WorkPackageDetails,
  workPackagesNeeding,
  type CurrentCriterion,
  type WorkPackageDetailsProps,
} from "./WorkPackageDetails.js";
export { openTodoCount, TODO_STATUS_ACTIONS, TodosView, type TodoAction, type TodosViewProps } from "./TodosView.js";
export { compareWords, type TextPart } from "./compareWords.js";
export { TextDifference, type TextDifferenceProps } from "./TextDifference.js";
export {
  childrenOf,
  deliverablesHolding,
  ENTITY_KIND_LABELS,
  entityStatus,
  entitySummary,
  indexProjection,
  isUntested,
  statusDescription,
  type IndexedEntity,
  type ProjectionCounts,
  type ProjectionIndex,
} from "./projectionIndex.js";
export { NodeStatus, type NodeStatusProps } from "./NodeStatus.js";
export { PLATFORMS_WITH_ICONS, PlatformIcon } from "./PlatformIcon.js";
export {
  describePlatformStatus,
  formatAge,
  GROUP_TEST_STATUS_DESCRIPTIONS,
  ResultBadge,
  TEST_RESULT_DESCRIPTIONS,
  TEST_STATUS_LABELS,
  TestResultsNotice,
  TestResultSummary,
  TestStatusPills,
  type TestResultSummaryProps,
} from "./TestResults.js";
export { Tooltip, type TooltipProps } from "./Tooltip.js";
