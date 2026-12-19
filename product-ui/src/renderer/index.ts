// Public entry point of the reusable review UI renderer.
// Everything exported here depends only on React and the projection view model contract.
export * from "../contract/projectionViewModel.js";
export { StatusBadge, UNTESTED_DESCRIPTION, UntestedBadge, type StatusBadgeProps } from "./Badges.js";
export { EntityDetails, type EntityDetailsProps } from "./EntityDetails.js";
export { ModelTree, type ModelTreeProps } from "./ModelTree.js";
export { ProductModelView, type ProductModelViewProps } from "./ProductModelView.js";
export {
  childrenOf,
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
export {
  FlakyBadge,
  formatAge,
  ResultBadge,
  TEST_RESULT_DESCRIPTIONS,
  TestResultsNotice,
  TestResultSummary,
  VERIFICATION_DESCRIPTIONS,
  VerificationBadge,
  VerificationCounts,
  type TestResultSummaryProps,
} from "./TestResults.js";
export { Tooltip, type TooltipProps } from "./Tooltip.js";
