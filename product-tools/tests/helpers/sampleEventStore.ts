import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { changeAcceptanceCriterion } from "../../src/commands/changeAcceptanceCriterion.js";
import { changeCapability } from "../../src/commands/changeCapability.js";
import { changeFeature } from "../../src/commands/changeFeature.js";
import { changeRequirement } from "../../src/commands/changeRequirement.js";
import { changeProduct } from "../../src/commands/changeProduct.js";
import { changeTest } from "../../src/commands/changeTest.js";
import { createCapability } from "../../src/commands/createCapability.js";
import { createFeature } from "../../src/commands/createFeature.js";
import { createProduct } from "../../src/commands/createProduct.js";
import { createRequirement } from "../../src/commands/createRequirement.js";
import { createTest } from "../../src/commands/createTest.js";
import { deprecateAcceptanceCriterion, deprecateRequirement, deprecateTest } from "../../src/commands/deprecateEntity.js";
import { deprecateFeature } from "../../src/commands/deprecateFeature.js";
import { moveFeature } from "../../src/commands/moveFeature.js";
import { moveRequirement } from "../../src/commands/moveRequirement.js";
import { moveAcceptanceCriterion } from "../../src/commands/moveAcceptanceCriterion.js";
import { moveTest } from "../../src/commands/moveTest.js";
import { setCapabilityStatus } from "../../src/commands/setCapabilityStatus.js";
import { setFeatureStatus } from "../../src/commands/setFeatureStatus.js";
import { addWorkPackageLink, changeWorkPackage, createWorkPackage, removeWorkPackageLink } from "../../src/commands/workPackages.js";
import {
  addDeliverableCriterion,
  changeDeliverable,
  createDeliverable,
  moveDeliverable,
  moveDeliverableCriterion,
  removeDeliverableCriterion,
  updateDeliverableCriterion,
  deprecateDeliverable,
} from "../../src/commands/deliverables.js";
import { projectModel } from "../../src/projection/projectModel.js";
import { setDeliverableStatus } from "../../src/commands/deliverableStatus.js";
import { deliverWorkPackage } from "../../src/commands/deliverWorkPackage.js";
import { createFeatureWithRequirement, createRequirementWithCriteria } from "./specify.js";

export type SampleEventStore = {
  root: string;
  eventsRoot: string;
  modelRoot: string;
};

/** Text of the entities in the sample store, for assertions. */
export const SAMPLE = {
  productName: "Sample Product",
  productDescription: "A product used as test data, whose description has changed.",
  capability2Description: "Shipping finished work.",
  capability1: "Plan work",
  capability2: "Ship work",
  feature1: "Write plans",
  feature1Description: "Lets users write and refine plans.",
  feature2: "Publish releases",
  feature3: "Retired idea",
  requirement1: "The system shall keep plans up to date.",
  acceptanceCriterion1: "Given a plan, when it is refined, then the refined text is kept.",
  acceptanceCriterion2: "Given a plan, when it is saved, then it can be read back.",
  test1: "Refine a plan and read back the refined text, a second time.",
  test3: "Retire an idea and check it is gone.",
  legacyTestFile: "tests/plans.test.ts",
  legacyTestName: "reads back a saved plan",
} as const;

const at = (minute: number) => `2026-06-01T09:${String(minute).padStart(2, "0")}:00.000Z`;

/**
 * Builds a small event store in a temporary folder, using the real commands
 * with fixed timestamps, so every event id and revision is predictable. It
 * contains every event type, and both shapes of TestCreated:
 *
 * - EVT-0001 ProductCreated PROD-001
 * - EVT-0002/0003 CapabilityAdded CAP-001, CAP-002
 * - EVT-0004..0007 FEAT-001 under CAP-001 with REQ-001, AC-001, AC-002
 * - EVT-0008..0010 FEAT-002 under CAP-001 with REQ-002, AC-003
 * - EVT-0011/0012 REQ-003 with AC-004 under FEAT-001
 * - EVT-0013 FeatureChanged FEAT-001; EVT-0014 RequirementChanged REQ-001; EVT-0015 AcceptanceCriterionChanged AC-001
 * - EVT-0016 FeatureMovedToCapability FEAT-002 to CAP-002
 * - EVT-0017..0019 FEAT-003 under CAP-002 with REQ-004, AC-005; EVT-0020 FeatureDeprecated FEAT-003
 * - EVT-0021 FeatureStatusChanged FEAT-001 implementation_ready; EVT-0022 CapabilityStatusChanged CAP-002 shaping
 * - EVT-0023 TestCreated TEST-001 for AC-001 (scenario); EVT-0024 TestChanged TEST-001
 * - EVT-0025 TestCreated TEST-002 for AC-002 (written before scenarios had descriptions)
 * - EVT-0026 RequirementMovedToFeature REQ-003, with AC-004, from FEAT-001 to FEAT-002
 * - EVT-0027 ProductChanged PROD-001; EVT-0028 CapabilityChanged CAP-002 (descriptions only)
 * - EVT-0029 TestCreated TEST-003 for AC-005; EVT-0030 TestDeprecated TEST-003;
 *   EVT-0031 AcceptanceCriterionDeprecated AC-005; EVT-0032 RequirementDeprecated REQ-004 (all under deprecated FEAT-003)
 * - EVT-0033 AcceptanceCriterionMovedToRequirement AC-004 from REQ-003 to REQ-002 (both in FEAT-002)
 * - EVT-0034 TestMovedToAcceptanceCriterion TEST-002 from AC-002 to AC-001 (both in FEAT-001)
 * - EVT-0035/0036 WorkPackageAdded WP-001, WP-002; EVT-0037 WorkPackageChanged WP-002 (size)
 * - EVT-0038 WorkPackageDependencyAdded and EVT-0039 WorkPackageContextAdded, WP-002 on WP-001;
 *   EVT-0040 WorkPackageDependencyRemoved and EVT-0041 WorkPackageContextRemoved, the same links
 * - EVT-0042 DeliverableAdded DEL-001 (criteria) and EVT-0043 DEL-002 (task) in WP-001; EVT-0044 DeliverableChanged DEL-002;
 *   EVT-0045 DeliverableMovedToWorkPackage DEL-002 to WP-002; EVT-0046 DeliverableAdded DEL-003 (criteria) in WP-002
 * - EVT-0047/0048 DeliverableCriterionAdded AC-001 and AC-005 (deprecated) to DEL-001;
 *   EVT-0049 DeliverableCriterionMoved AC-001 to DEL-003; EVT-0050 DeliverableCriterionRemoved AC-005 from DEL-001
 * - EVT-0051 DeliverableCriterionAdded AC-004 to DEL-003; EVT-0052 AcceptanceCriterionChanged AC-004;
 *   EVT-0053 DeliverableCriterionUpdated AC-004 in DEL-003; EVT-0054 DeliverableStatusChanged DEL-002 to in progress
 * - EVT-0055 WorkPackageAdded WP-003; EVT-0056 DeliverableAdded DEL-004 (owner action) in WP-003;
 *   EVT-0057 DeliverableStatusChanged DEL-004 to done; EVT-0058 WorkPackageDelivered WP-003;
 *   EVT-0059 DeliverableDeprecated DEL-002
 *
 * The product model is projected into modelRoot.
 */
export async function createSampleEventStore(prefix = "sample-event-store-"): Promise<SampleEventStore> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  const eventsRoot = path.join(root, "product-events");
  const modelRoot = path.join(root, "product-model");
  const common = { eventsRoot, modelRoot };

  await createProduct({ name: SAMPLE.productName, description: "A product used as test data.", occurredAt: at(0), ...common });
  await createCapability({ name: SAMPLE.capability1, description: "Planning.", occurredAt: at(1), ...common });
  await createCapability({ name: SAMPLE.capability2, description: "Shipping.", occurredAt: at(2), ...common });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: SAMPLE.feature1,
    description: "Lets users write plans.",
    requirementDescription: "The system shall keep plans.",
    acceptanceCriterionTexts: ["Given a plan, when it is refined, then it is kept.", SAMPLE.acceptanceCriterion2],
    occurredAt: at(3),
    ...common,
  });
  await createFeatureWithRequirement({
    capabilityId: "CAP-001",
    name: SAMPLE.feature2,
    description: "Publishes releases.",
    requirementDescription: "The system shall publish releases.",
    acceptanceCriterionTexts: ["Given a release, when it is published, then it is visible."],
    occurredAt: at(4),
    ...common,
  });
  await createRequirementWithCriteria({
    featureId: "FEAT-001",
    description: "The system shall list plans.",
    acceptanceCriterionTexts: ["Given saved plans, when they are listed, then each appears once."],
    occurredAt: at(5),
    ...common,
  });
  await changeFeature({ featureId: "FEAT-001", description: SAMPLE.feature1Description, occurredAt: at(6), ...common });
  await changeRequirement({ requirementId: "REQ-001", description: SAMPLE.requirement1, occurredAt: at(7), ...common });
  await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-001", text: SAMPLE.acceptanceCriterion1, occurredAt: at(8), ...common });
  await moveFeature({ featureId: "FEAT-002", capabilityId: "CAP-002", occurredAt: at(9), ...common });
  await createFeatureWithRequirement({
    capabilityId: "CAP-002",
    name: SAMPLE.feature3,
    description: "An idea that was dropped.",
    requirementDescription: "The system shall do the retired thing.",
    acceptanceCriterionTexts: ["Given the retired thing, when it runs, then nothing happens."],
    occurredAt: at(10),
    ...common,
  });
  await deprecateFeature({ featureId: "FEAT-003", reason: "Dropped.", occurredAt: at(11), ...common });
  await setFeatureStatus({ featureId: "FEAT-001", status: "implementation_ready", occurredAt: at(12), ...common });
  await setCapabilityStatus({ capabilityId: "CAP-002", status: "shaping", occurredAt: at(13), ...common });
  await createTest({ acceptanceCriterionId: "AC-001", description: "Refine a plan and read back the refined text.", occurredAt: at(14), ...common });
  await changeTest({ testId: "TEST-001", description: SAMPLE.test1, occurredAt: at(15), ...common });

  // A test recorded before scenarios had descriptions: no command writes this shape any more.
  const directory = path.join(eventsRoot, "2026", "06", "01");
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, "EVT-20260601-0025-test-created.yaml"),
    YAML.stringify({
      id: "EVT-20260601-0025",
      type: "TestCreated",
      occurred_at: at(16),
      actor: { type: "agent", id: "test_agent" },
      payload: { test_id: "TEST-002", acceptance_criterion_id: "AC-002", file_path: SAMPLE.legacyTestFile, test_name: SAMPLE.legacyTestName },
    }),
    "utf8",
  );
  await moveRequirement({ requirementId: "REQ-003", featureId: "FEAT-002", occurredAt: at(17), ...common });
  await changeProduct({ description: SAMPLE.productDescription, occurredAt: at(18), ...common });
  await changeCapability({ capabilityId: "CAP-002", description: SAMPLE.capability2Description, occurredAt: at(19), ...common });
  await createTest({ acceptanceCriterionId: "AC-005", description: SAMPLE.test3, occurredAt: at(20), ...common });
  await deprecateTest({ testId: "TEST-003", reason: "Replaced by a manual check.", occurredAt: at(21), ...common });
  await deprecateAcceptanceCriterion({ acceptanceCriterionId: "AC-005", reason: "No longer applies.", occurredAt: at(22), ...common });
  await deprecateRequirement({ requirementId: "REQ-004", reason: "The idea was dropped.", occurredAt: at(23), ...common });
  await moveAcceptanceCriterion({ acceptanceCriterionId: "AC-004", requirementId: "REQ-002", occurredAt: at(24), ...common });
  await moveTest({ testId: "TEST-002", acceptanceCriterionId: "AC-001", occurredAt: at(25), ...common });
  await createWorkPackage({ name: "Plan writing", brief: "Build plan writing.", size: "small", occurredAt: at(26), ...common });
  await createWorkPackage({ name: "Release publishing", brief: "Build release publishing.", occurredAt: at(27), ...common });
  await changeWorkPackage({ workPackageId: "WP-002", size: "large", occurredAt: at(28), ...common });
  const link = { workPackageId: "WP-002", linkedWorkPackageId: "WP-001", ...common };
  await addWorkPackageLink("dependency", { ...link, occurredAt: at(29) });
  await addWorkPackageLink("context", { ...link, occurredAt: at(30) });
  await removeWorkPackageLink("dependency", { ...link, occurredAt: at(31) });
  await removeWorkPackageLink("context", { ...link, occurredAt: at(32) });
  await createDeliverable({ workPackageId: "WP-001", kind: "criteria", name: "Plan criteria", description: "The criteria for plans.", occurredAt: at(33), ...common });
  await createDeliverable({ workPackageId: "WP-001", kind: "task", name: "Docs", description: "Update the docs.", doneWhen: "The README describes plans.", occurredAt: at(34), ...common });
  await changeDeliverable({ deliverableId: "DEL-002", description: "Update the user docs.", occurredAt: at(35), ...common });
  await moveDeliverable({ deliverableId: "DEL-002", workPackageId: "WP-002", occurredAt: at(36), ...common });
  await createDeliverable({ workPackageId: "WP-002", kind: "criteria", name: "Release criteria", description: "The criteria for releases.", occurredAt: at(37), ...common });
  await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-001", occurredAt: at(38), ...common });
  await addDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-005", occurredAt: at(39), ...common });
  await moveDeliverableCriterion({ deliverableId: "DEL-003", acceptanceCriterionId: "AC-001", occurredAt: at(40), ...common });
  await removeDeliverableCriterion({ deliverableId: "DEL-001", acceptanceCriterionId: "AC-005", occurredAt: at(41), ...common });
  await addDeliverableCriterion({ deliverableId: "DEL-003", acceptanceCriterionId: "AC-004", occurredAt: at(42), ...common });
  await changeAcceptanceCriterion({ acceptanceCriterionId: "AC-004", text: "Given saved plans, when they are listed, then each appears once, newest first.", occurredAt: at(43), ...common });
  await updateDeliverableCriterion({ acceptanceCriterionId: "AC-004", reason: "Listing order was agreed.", occurredAt: at(44), ...common });
  await setDeliverableStatus({ deliverableId: "DEL-002", status: "in-progress", occurredAt: at(45), ...common });
  await createWorkPackage({ name: "Launch", brief: "Announce plans.", occurredAt: at(46), ...common });
  await createDeliverable({ workPackageId: "WP-003", kind: "owner-action", name: "Announce", description: "Tell users.", doneWhen: "Users have been told.", occurredAt: at(47), ...common });
  await setDeliverableStatus({ deliverableId: "DEL-004", status: "done", commit: null, occurredAt: at(48), ...common });
  await deliverWorkPackage({ workPackageId: "WP-003", commit: null, occurredAt: at(49), ...common });
  await deprecateDeliverable({ deliverableId: "DEL-002", reason: "The docs are written elsewhere.", occurredAt: at(50), ...common });
  await projectModel(eventsRoot, modelRoot);

  return { root, eventsRoot, modelRoot };
}

/** The projection summary of the sample store. */
export const SAMPLE_SUMMARY = {
  eventCount: 59,
  capabilityCount: 2,
  featureCount: 3,
  requirementCount: 4,
  acceptanceCriterionCount: 5,
  testCount: 3,
  lastEventId: "EVT-20260601-0059",
  lastOccurredAt: at(50),
} as const;
