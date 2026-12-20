// SPDX-License-Identifier: GPL-3.0-or-later
import type { ProductModelState, ProjectionSummary } from "./types.js";

export function renderProjectDocument(state: ProductModelState, summary: ProjectionSummary): string {
  const capabilities = [...state.capabilities.values()].sort((a, b) => a.id.localeCompare(b.id));

  const sections = [
    `# ${state.product.name}`,
    "",
    state.product.description,
    "",
    "# Summary",
    "",
    `- Product ID: ${state.product.id}`,
    `- Capabilities: ${summary.capabilityCount}`,
    `- Features: ${summary.featureCount}`,
    `- Requirements: ${summary.requirementCount}`,
    `- Acceptance Criteria: ${summary.acceptanceCriterionCount}`,
    `- Tests: ${summary.testCount}`,
    `- Projected from events: ${summary.eventCount}`,
    `- Last event: ${summary.lastEventId} @ ${summary.lastOccurredAt}`,
    "",
    "# Capabilities",
    "",
    ...capabilities.flatMap((capability) => renderCapabilitySection(state, capability.id)),
  ];

  return sections.join("\n");
}

function renderCapabilitySection(state: ProductModelState, capabilityId: string): string[] {
  const capability = state.capabilities.get(capabilityId);
  if (!capability) {
    throw new Error(`Missing capability '${capabilityId}' while rendering project document`);
  }

  const capabilityStatusSuffix = capability.status !== "active" ? ` (${capability.status})` : "";

  const lines = [
    `## ${capability.id} — ${capability.name}${capabilityStatusSuffix}`,
    "",
    capability.description,
    ...(capability.statusReason ? [`Status reason: ${capability.statusReason}`, ""] : []),
    "",
  ];

  const featureIds = [...capability.featureIds].sort();
  if (featureIds.length === 0) {
    lines.push("- No features defined.", "");
    return lines;
  }

  for (const featureId of featureIds) {
    lines.push(...renderFeatureSection(state, featureId));
  }

  return lines;
}

function renderFeatureSection(state: ProductModelState, featureId: string): string[] {
  const feature = state.features.get(featureId);
  if (!feature) {
    throw new Error(`Missing feature '${featureId}' while rendering project document`);
  }

  const featureStatusSuffix = feature.status !== "active" ? ` (${feature.status})` : "";

  const lines = [
    `### ${feature.id} — ${feature.name}${featureStatusSuffix}`,
    "",
    feature.description,
    ...(feature.statusReason ? [`Status reason: ${feature.statusReason}`, ""] : []),
    ...(feature.deprecatedReason ? [`Deprecated reason: ${feature.deprecatedReason}`, ""] : []),
    "",
  ];

  const requirementIds = [...feature.requirementIds].sort();
  if (requirementIds.length === 0) {
    lines.push("- No requirements defined.", "");
    return lines;
  }

  lines.push("Requirements:", "");
  for (const requirementId of requirementIds) {
    lines.push(...renderRequirementSection(state, requirementId));
  }

  return lines;
}

function renderRequirementSection(state: ProductModelState, requirementId: string): string[] {
  const requirement = state.requirements.get(requirementId);
  if (!requirement) {
    throw new Error(`Missing requirement '${requirementId}' while rendering project document`);
  }

  const lines = [
    `- **${requirement.id}**${deprecatedNote(requirement)}: ${requirement.description}`,
  ];

  const acceptanceCriterionIds = [...requirement.acceptanceCriterionIds].sort();
  if (acceptanceCriterionIds.length === 0) {
    lines.push("  - No acceptance criteria defined.", "");
    return lines;
  }

  lines.push("  - Acceptance criteria:");
  for (const acceptanceCriterionId of acceptanceCriterionIds) {
    lines.push(...renderAcceptanceCriterionSection(state, acceptanceCriterionId));
  }
  lines.push("");

  return lines;
}

function renderAcceptanceCriterionSection(state: ProductModelState, acceptanceCriterionId: string): string[] {
  const acceptanceCriterion = state.acceptanceCriteria.get(acceptanceCriterionId);
  if (!acceptanceCriterion) {
    throw new Error(`Missing acceptance criterion '${acceptanceCriterionId}' while rendering project document`);
  }

  const tests = [...state.tests.values()]
    .filter((test) => test.acceptanceCriterionId === acceptanceCriterionId)
    .sort((a, b) => a.id.localeCompare(b.id));

  const testSuffix = tests.length > 0
    ? ` ${tests.map((test) => `\`${test.id}\`${deprecatedNote(test)}`).join(", ")}.`
    : "";

  return [`    - **${acceptanceCriterion.id}**${deprecatedNote(acceptanceCriterion)}: ${acceptanceCriterion.text}${testSuffix}`];
}

/** " *(deprecated: reason)*" after a deprecated requirement, acceptance criterion or test scenario. */
function deprecatedNote(entity: { deprecatedReason?: string }): string {
  return entity.deprecatedReason !== undefined ? ` *(deprecated: ${entity.deprecatedReason})*` : "";
}
