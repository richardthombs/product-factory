import { createAcceptanceCriterion } from "../../src/commands/createAcceptanceCriterion.js";
import { createFeature, type CreateFeatureOptions } from "../../src/commands/createFeature.js";
import { createRequirement, type CreateRequirementOptions } from "../../src/commands/createRequirement.js";

type Specified = { acceptanceCriterionIds: string[]; eventIds: string[]; files: string[] };

/**
 * Adds a requirement with acceptance criteria to a feature, one command each, as a
 * person would: create-requirement, then create-acceptance-criterion for each text.
 */
export async function createRequirementWithCriteria(
  options: CreateRequirementOptions & { acceptanceCriterionTexts: string[] },
): Promise<Specified & { requirementId: string }> {
  const { acceptanceCriterionTexts, ...requirementOptions } = options;
  const requirement = await createRequirement(requirementOptions);
  const result = { requirementId: requirement.requirementId, acceptanceCriterionIds: [] as string[], eventIds: [requirement.eventId], files: [requirement.file] };
  for (const text of acceptanceCriterionTexts) {
    const { featureId: _featureId, description: _description, ...shared } = requirementOptions;
    const criterion = await createAcceptanceCriterion({ ...shared, requirementId: requirement.requirementId, text });
    result.acceptanceCriterionIds.push(criterion.acceptanceCriterionId);
    result.eventIds.push(criterion.eventId);
    result.files.push(criterion.file);
  }
  return result;
}

/** Adds a feature with a first requirement and its acceptance criteria, one command each. */
export async function createFeatureWithRequirement(
  options: CreateFeatureOptions & { requirementDescription: string; acceptanceCriterionTexts: string[] },
): Promise<Specified & { featureId: string; requirementId: string }> {
  const { requirementDescription, acceptanceCriterionTexts, ...featureOptions } = options;
  const feature = await createFeature(featureOptions);
  const { capabilityId: _capabilityId, name: _name, description: _description, ...shared } = featureOptions;
  const requirement = await createRequirementWithCriteria({ ...shared, featureId: feature.featureId, description: requirementDescription, acceptanceCriterionTexts });
  return { featureId: feature.featureId, ...requirement, eventIds: [feature.eventId, ...requirement.eventIds], files: [feature.file, ...requirement.files] };
}
