// SPDX-License-Identifier: GPL-3.0-or-later
import type { CommandSpec } from "./args.js";
import { command as changeAcceptanceCriterion } from "./change-acceptance-criterion.js";
import { command as changeCapability } from "./change-capability.js";
import { command as changeFeature } from "./change-feature.js";
import { command as changeProduct } from "./change-product.js";
import { command as changeRequirement } from "./change-requirement.js";
import { command as changeTest } from "./change-test.js";
import { command as createAcceptanceCriterion } from "./create-acceptance-criterion.js";
import { command as createCapability } from "./create-capability.js";
import { command as createFeature } from "./create-feature.js";
import { command as createProduct } from "./create-product.js";
import { command as createRequirement } from "./create-requirement.js";
import { command as createTest } from "./create-test.js";
import { command as deprecateAcceptanceCriterion } from "./deprecate-acceptance-criterion.js";
import { command as deprecateFeature } from "./deprecate-feature.js";
import { command as deprecateRequirement } from "./deprecate-requirement.js";
import { command as deprecateTest } from "./deprecate-test.js";
import { command as moveAcceptanceCriterion } from "./move-acceptance-criterion.js";
import { command as moveFeature } from "./move-feature.js";
import { command as moveRequirement } from "./move-requirement.js";
import { command as moveTest } from "./move-test.js";
import { command as setCapabilityStatus } from "./set-capability-status.js";
import { command as setFeatureStatus } from "./set-feature-status.js";
import { command as createWorkPackage } from "./create-work-package.js";
import { command as changeWorkPackage } from "./change-work-package.js";
import { command as addWorkPackageDependency } from "./add-work-package-dependency.js";
import { command as removeWorkPackageDependency } from "./remove-work-package-dependency.js";
import { command as addWorkPackageContext } from "./add-work-package-context.js";
import { command as removeWorkPackageContext } from "./remove-work-package-context.js";
import {
  addDeliverableCriterionCommand,
  changeDeliverableCommand,
  createDeliverableCommand,
  moveDeliverableCommand,
  moveDeliverableCriterionCommand,
  removeDeliverableCriterionCommand,
  setDeliverableStatusCommand,
  deliverWorkPackageCommand,
  deprecateDeliverableCommand,
  updateDeliverableCriterionCommand,
} from "./deliverableCommands.js";

/** A command that changes the product model: it can make its change without printing. */
export type ChangeCommandSpec = CommandSpec & { execute: NonNullable<CommandSpec["execute"]> };

/**
 * Every command that creates, changes, moves or deprecates an entity, sets a
 * status, adds or removes a link, or updates a planned criterion. The MCP
 * server offers a tool for each.
 */
export const CHANGE_COMMANDS: readonly ChangeCommandSpec[] = [
  createProduct,
  createCapability,
  createFeature,
  createRequirement,
  createAcceptanceCriterion,
  createTest,
  changeProduct,
  changeCapability,
  changeFeature,
  changeRequirement,
  changeAcceptanceCriterion,
  changeTest,
  moveFeature,
  moveRequirement,
  moveAcceptanceCriterion,
  moveTest,
  deprecateFeature,
  deprecateRequirement,
  deprecateAcceptanceCriterion,
  deprecateTest,
  setFeatureStatus,
  setCapabilityStatus,
  createWorkPackage,
  changeWorkPackage,
  addWorkPackageDependency,
  removeWorkPackageDependency,
  addWorkPackageContext,
  removeWorkPackageContext,
  createDeliverableCommand,
  changeDeliverableCommand,
  moveDeliverableCommand,
  addDeliverableCriterionCommand,
  removeDeliverableCriterionCommand,
  moveDeliverableCriterionCommand,
  updateDeliverableCriterionCommand,
  setDeliverableStatusCommand,
  deliverWorkPackageCommand,
  deprecateDeliverableCommand,
].map((spec) => {
  if (!spec.execute) {
    throw new Error(`${spec.name} cannot make its change without printing`);
  }
  return spec as ChangeCommandSpec;
});
