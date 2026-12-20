// SPDX-License-Identifier: GPL-3.0-or-later
import type { ProductModelState } from "../projection/types.js";

export type DeprecatableKind = "requirement" | "acceptance_criterion" | "test";

export const DEPRECATABLE_LABELS: Record<DeprecatableKind, string> = {
  requirement: "Requirement",
  acceptance_criterion: "Acceptance criterion",
  test: "Test scenario",
};

/** Where an entity's deprecation comes from: the entity itself, or the requirement or acceptance criterion above it. */
export type Deprecation = {
  kind: DeprecatableKind;
  id: string;
  reason: string;
};

/**
 * The deprecation that applies to a requirement, acceptance criterion or test
 * scenario: its own, or else that of the acceptance criterion or requirement
 * above it, since everything beneath a deprecated entity is deprecated too.
 * Undefined when none applies, or the entity does not exist.
 */
export function deprecationOf(state: ProductModelState, kind: DeprecatableKind, id: string): Deprecation | undefined {
  switch (kind) {
    case "test": {
      const test = state.tests.get(id);
      if (!test) {
        return undefined;
      }
      return test.deprecatedReason !== undefined
        ? { kind, id, reason: test.deprecatedReason }
        : deprecationOf(state, "acceptance_criterion", test.acceptanceCriterionId);
    }
    case "acceptance_criterion": {
      const acceptanceCriterion = state.acceptanceCriteria.get(id);
      if (!acceptanceCriterion) {
        return undefined;
      }
      return acceptanceCriterion.deprecatedReason !== undefined
        ? { kind, id, reason: acceptanceCriterion.deprecatedReason }
        : deprecationOf(state, "requirement", acceptanceCriterion.requirementId);
    }
    case "requirement": {
      const requirement = state.requirements.get(id);
      return requirement?.deprecatedReason !== undefined ? { kind, id, reason: requirement.deprecatedReason } : undefined;
    }
  }
}

export function isDeprecated(state: ProductModelState, kind: DeprecatableKind, id: string): boolean {
  return deprecationOf(state, kind, id) !== undefined;
}

/**
 * Stops a command that would add beneath, change or move a deprecated
 * requirement, acceptance criterion or test scenario, saying which is deprecated and why.
 */
export function refuseIfDeprecated(state: ProductModelState, kind: DeprecatableKind, id: string, action: string): void {
  const deprecation = deprecationOf(state, kind, id);
  if (!deprecation) {
    return;
  }
  const through = deprecation.id === id ? "" : `, because ${DEPRECATABLE_LABELS[deprecation.kind].toLowerCase()} ${deprecation.id} above it is deprecated`;
  throw new Error(`${DEPRECATABLE_LABELS[kind]} ${id} is deprecated${through} (${deprecation.reason}), so ${action}.`);
}
