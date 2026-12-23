// SPDX-License-Identifier: GPL-3.0-or-later
import { z } from "zod";
import { CAPABILITY_STATUSES, FEATURE_STATUSES } from "../domain/status.js";

// occurred_at must be a UTC instant with a trailing Z. Offsets and zone-less
// local times are rejected because replay ordering compares points in time.
const isoTimestamp = z
  .string()
  .datetime({ message: "must be a UTC timestamp ending in Z, such as 2026-06-01T09:00:00.000Z" });

const actorSchema = z.object({
  type: z.enum(["agent", "human", "system"]),
  id: z.string().min(1),
});

const sourceSchema = z
  .object({
    change_proposal_id: z.string().min(1).optional(),
    conversation_id: z.string().min(1).optional(),
  })
  .strict();

const eventIdSchema = z.string().regex(/^EVT-[A-Z0-9-]+$/);
const productIdSchema = z.string().regex(/^PROD-[A-Z0-9-]+$/);
const capabilityIdSchema = z.string().regex(/^CAP-[A-Z0-9-]+$/);
const featureIdSchema = z.string().regex(/^FEAT-[A-Z0-9-]+$/);
const requirementIdSchema = z.string().regex(/^REQ-[A-Z0-9-]+$/);
const acceptanceCriterionIdSchema = z.string().regex(/^AC-[A-Z0-9-]+$/);
const testIdSchema = z.string().regex(/^TEST-[A-Z0-9-]+$/);
const workPackageIdSchema = z.string().regex(/^WP-[A-Z0-9-]+$/);
const deliverableIdSchema = z.string().regex(/^DEL-[A-Z0-9-]+$/);

/** How big a piece of delivery work is, as its planner judges it. */
export const WORK_PACKAGE_SIZES = ["small", "medium", "large"] as const;
export type WorkPackageSize = (typeof WORK_PACKAGE_SIZES)[number];

/**
 * What a deliverable is: a group of acceptance-criterion changes, a task with
 * no specification behind it, or something only a person can do.
 */
export const DELIVERABLE_KINDS = ["criteria", "task", "owner_action"] as const;
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];

/** How far a deliverable has got. Moving back is allowed until its work package is delivered. */
export const DELIVERABLE_STATUSES = ["not_started", "in_progress", "done"] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];

export const ENTITY_TYPES = [
  "product",
  "capability",
  "feature",
  "requirement",
  "acceptance_criterion",
  "test",
  "work_package",
  "deliverable",
] as const;

export const entityTypeSchema = z.enum(ENTITY_TYPES);

export const concurrencyPreconditionSchema = z
  .object({
    entity_type: entityTypeSchema,
    entity_id: z.string().min(1),
    expected_revision: z.number().int().positive(),
    expected_last_entity_event_id: eventIdSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const entityIdSchema = entityIdSchemaForType(value.entity_type);
    if (!entityIdSchema.safeParse(value.entity_id).success) {
      context.addIssue({
        code: "custom",
        path: ["entity_id"],
        message: `entity_id '${value.entity_id}' is not valid for entity_type '${value.entity_type}'`,
      });
    }
  });

export const concurrencyMetadataSchema = z
  .object({
    preconditions: z.array(concurrencyPreconditionSchema).min(1),
  })
  .strict();

export const metadataSchema = z
  .object({
    concurrency: concurrencyMetadataSchema.optional(),
  })
  .catchall(z.unknown());

export const productCreatedPayloadSchema = z
  .object({
    product_id: productIdSchema,
    name: z.string().min(1),
    description: z.string().min(1),
  })
  .strict();

export const capabilityAddedPayloadSchema = z
  .object({
    capability_id: capabilityIdSchema,
    name: z.string().min(1),
    description: z.string().min(1),
  })
  .strict();

export const featureAddedPayloadSchema = z
  .object({
    feature_id: featureIdSchema,
    capability_id: capabilityIdSchema,
    name: z.string().min(1),
    description: z.string().min(1),
  })
  .strict();

export const requirementAddedPayloadSchema = z
  .object({
    requirement_id: requirementIdSchema,
    feature_id: featureIdSchema,
    description: z.string().min(1),
  })
  .strict();

export const acceptanceCriterionAddedPayloadSchema = z
  .object({
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    requirement_id: requirementIdSchema,
    text: z.string().min(1),
  })
  .strict();

export const requirementDeprecatedPayloadSchema = z
  .object({
    requirement_id: requirementIdSchema,
    reason: z.string().min(1),
  })
  .strict();

export const acceptanceCriterionDeprecatedPayloadSchema = z
  .object({
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    reason: z.string().min(1),
  })
  .strict();

export const testDeprecatedPayloadSchema = z
  .object({
    test_id: testIdSchema,
    reason: z.string().min(1),
  })
  .strict();

export const productChangedPayloadSchema = z
  .object({
    product_id: productIdSchema,
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: "a ProductChanged event must change the name, the description or both",
  });

export const capabilityChangedPayloadSchema = z
  .object({
    capability_id: capabilityIdSchema,
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: "a CapabilityChanged event must change the name, the description or both",
  });

export const featureChangedPayloadSchema = z
  .object({
    feature_id: featureIdSchema,
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: "a FeatureChanged event must change the name, the description or both",
  });

export const requirementChangedPayloadSchema = z
  .object({
    requirement_id: requirementIdSchema,
    description: z.string().min(1),
  })
  .strict();

export const acceptanceCriterionChangedPayloadSchema = z
  .object({
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    text: z.string().min(1),
  })
  .strict();

export const featureMovedToCapabilityPayloadSchema = z
  .object({
    feature_id: featureIdSchema,
    capability_id: capabilityIdSchema,
  })
  .strict();

export const requirementMovedToFeaturePayloadSchema = z
  .object({
    requirement_id: requirementIdSchema,
    feature_id: featureIdSchema,
  })
  .strict();

export const acceptanceCriterionMovedToRequirementPayloadSchema = z
  .object({
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    requirement_id: requirementIdSchema,
  })
  .strict();

export const testMovedToAcceptanceCriterionPayloadSchema = z
  .object({
    test_id: testIdSchema,
    acceptance_criterion_id: acceptanceCriterionIdSchema,
  })
  .strict();

export const featureDeprecatedPayloadSchema = z
  .object({
    feature_id: featureIdSchema,
    reason: z.string().min(1),
  })
  .strict();

export const featureStatusChangedPayloadSchema = z
  .object({
    feature_id: featureIdSchema,
    status: z.enum(FEATURE_STATUSES),
    reason: z.string().min(1).optional(),
  })
  .strict();

export const capabilityStatusChangedPayloadSchema = z
  .object({
    capability_id: capabilityIdSchema,
    status: z.enum(CAPABILITY_STATUSES),
    reason: z.string().min(1).optional(),
  })
  .strict();

/** An operating system name as test runs record it: linux, windows, macos, or another lower-case name. */
export const platformNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]*$/, "must be a platform name such as linux, windows or macos");

/** Platforms a test scenario does not apply to. Results reported on them are ignored. */
const excludedPlatformsSchema = z
  .array(platformNameSchema)
  .refine((platforms) => new Set(platforms).size === platforms.length, "must not list a platform twice");

export const testCreatedPayloadSchema = z
  .object({
    test_id: testIdSchema,
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    // A test is a scenario: a description of what it checks. The test code refers to the TEST id.
    description: z.string().min(1).optional(),
    // Recorded only by TestCreated events written before tests had scenario descriptions.
    file_path: z.string().min(1).optional(),
    test_name: z.string().min(1).optional(),
    // Platforms the scenario does not apply to. Absent when it applies to every platform.
    excluded_platforms: excludedPlatformsSchema.refine((platforms) => platforms.length > 0, "must list at least one platform").optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const hasLocator = value.file_path !== undefined || value.test_name !== undefined;
    if (hasLocator && (value.file_path === undefined || value.test_name === undefined)) {
      context.addIssue({
        code: "custom",
        message: "file_path and test_name must be given together",
      });
    }
    if (value.description === undefined && !hasLocator) {
      context.addIssue({
        code: "custom",
        path: ["description"],
        message: "a test scenario description is required",
      });
    }
  });

export const testChangedPayloadSchema = z
  .object({
    test_id: testIdSchema,
    description: z.string().min(1).optional(),
    // Replaces the platforms the scenario does not apply to; an empty list means it applies to every platform.
    excluded_platforms: excludedPlatformsSchema.optional(),
  })
  .strict()
  .refine((value) => value.description !== undefined || value.excluded_platforms !== undefined, {
    message: "a TestChanged event must change the description, the excluded platforms or both",
  });

/**
 * The newest event format version this release reads, and the one every event it
 * writes records in format_version. An event without format_version is version 1.
 */
export const EVENT_FORMAT_VERSION = 1;

// Work packages: briefs for pieces of delivery work, kept apart from the product model's tree.

export const workPackageAddedPayloadSchema = z
  .object({
    work_package_id: workPackageIdSchema,
    name: z.string().min(1),
    brief: z.string().min(1),
    size: z.enum(WORK_PACKAGE_SIZES).optional(),
  })
  .strict();

export const workPackageChangedPayloadSchema = z
  .object({
    work_package_id: workPackageIdSchema,
    name: z.string().min(1).optional(),
    brief: z.string().min(1).optional(),
    size: z.enum(WORK_PACKAGE_SIZES).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.brief !== undefined || value.size !== undefined, {
    message: "a WorkPackageChanged event must change the name, the brief, the size or more than one of them",
  });

/** A dependency of one work package on another: the first cannot be finished before the second. */
export const workPackageDependencyPayloadSchema = z
  .object({
    work_package_id: workPackageIdSchema,
    depends_on_work_package_id: workPackageIdSchema,
  })
  .strict();

/** A work package referred to for context, such as a shared design, without depending on it. */
export const workPackageContextPayloadSchema = z
  .object({
    work_package_id: workPackageIdSchema,
    context_work_package_id: workPackageIdSchema,
  })
  .strict();

/** Tasks and owner actions say what done means; a criteria deliverable is done when its criteria are. */
function checkDoneWhen(value: { kind?: DeliverableKind; done_when?: string }, context: z.RefinementCtx) {
  if (value.kind === "criteria" && value.done_when !== undefined) {
    context.addIssue({ code: "custom", path: ["done_when"], message: "a criteria deliverable has no done_when: it is done when its criteria are" });
  }
  if ((value.kind === "task" || value.kind === "owner_action") && value.done_when === undefined) {
    context.addIssue({ code: "custom", path: ["done_when"], message: `a ${value.kind === "task" ? "task" : "owner action"} must say what done means` });
  }
}

export const deliverableAddedPayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    work_package_id: workPackageIdSchema,
    kind: z.enum(DELIVERABLE_KINDS),
    name: z.string().min(1),
    description: z.string().min(1),
    done_when: z.string().min(1).optional(),
  })
  .strict()
  .superRefine(checkDoneWhen);

export const deliverableChangedPayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    done_when: z.string().min(1).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.description !== undefined || value.done_when !== undefined, {
    message: "a DeliverableChanged event must change the name, the description, what done means or more than one of them",
  });

export const deliverableMovedToWorkPackagePayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    work_package_id: workPackageIdSchema,
  })
  .strict();

/** An acceptance criterion as it was at one revision: its text, and why it was deprecated if it was. */
export const criterionSnapshotSchema = z
  .object({
    revision: z.number().int().positive(),
    text: z.string().min(1),
    deprecated_reason: z.string().min(1).optional(),
  })
  .strict();

/**
 * Where the work on a criterion starts from: not known, or the criterion as it
 * was at the merge-base of the current branch and a base branch, with no
 * criterion when it did not exist there.
 */
export const criterionStartingPointSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("unknown") }).strict(),
  z
    .object({
      source: z.literal("merge_base"),
      base_branch: z.string().min(1),
      commit: z.string().regex(/^[0-9a-f]{40,64}$/, "must be a full commit id"),
      criterion: criterionSnapshotSchema.optional(),
    })
    .strict(),
  // The target recorded by the most recently delivered deliverable that held the criterion.
  z
    .object({
      source: z.literal("delivered"),
      deliverable_id: deliverableIdSchema,
      work_package_id: workPackageIdSchema,
      criterion: criterionSnapshotSchema,
    })
    .strict(),
]);

export const deliverableCriterionAddedPayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    starting: criterionStartingPointSchema,
    target: criterionSnapshotSchema,
  })
  .strict();

/** A criterion in a deliverable brought up to date: its target becomes the criterion as it is now. */
export const deliverableCriterionUpdatedPayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    target: criterionSnapshotSchema,
    reason: z.string().min(1),
  })
  .strict();

export const deliverableCriterionRemovedPayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    acceptance_criterion_id: acceptanceCriterionIdSchema,
  })
  .strict();

export const deliverableCriterionMovedPayloadSchema = z
  .object({
    acceptance_criterion_id: acceptanceCriterionIdSchema,
    from_deliverable_id: deliverableIdSchema,
    to_deliverable_id: deliverableIdSchema,
  })
  .strict();

/** A test run used as evidence: where it ran, at which commit, and whether it had uncommitted changes. */
export const evidenceRunSchema = z
  .object({
    run_id: z.string().min(1),
    /** "local", or the name of the configured source it was imported from. */
    source: z.string().min(1),
    platform: z.string().min(1).optional(),
    commit: z.string().min(1).optional(),
    dirty: z.boolean(),
  })
  .strict();

/** What shows a deliverable is done: the commit, when known, and the test runs whose results were used. */
export const deliveryEvidenceSchema = z
  .object({
    commit: z.string().min(1).optional(),
    runs: z.array(evidenceRunSchema).optional(),
  })
  .strict();

export const deliverableStatusChangedPayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    status: z.enum(DELIVERABLE_STATUSES),
    reason: z.string().min(1).optional(),
    evidence: deliveryEvidenceSchema.optional(),
  })
  .strict()
  .refine((value) => value.evidence === undefined || value.status === "done", {
    message: "only a DeliverableStatusChanged event that sets done records evidence",
    path: ["evidence"],
  });

/** Records a work package as delivered, locking it and its deliverables, with the commit and the test runs used. */
export const workPackageDeliveredPayloadSchema = z
  .object({
    work_package_id: workPackageIdSchema,
    evidence: deliveryEvidenceSchema,
  })
  .strict();

/** Retires a deliverable that is no longer wanted. It stays in its work package and its history. */
export const deliverableDeprecatedPayloadSchema = z
  .object({
    deliverable_id: deliverableIdSchema,
    reason: z.string().min(1),
  })
  .strict();

export type EvidenceRun = z.infer<typeof evidenceRunSchema>;
export type DeliveryEvidence = z.infer<typeof deliveryEvidenceSchema>;

/** Every event type this release knows. */
export const EVENT_TYPES = [
  "ProductCreated",
  "CapabilityAdded",
  "FeatureAdded",
  "RequirementAdded",
  "AcceptanceCriterionAdded",
  "FeatureChanged",
  "RequirementChanged",
  "AcceptanceCriterionChanged",
  "FeatureMovedToCapability",
  "RequirementMovedToFeature",
  "FeatureDeprecated",
  "FeatureStatusChanged",
  "CapabilityStatusChanged",
  "TestCreated",
  "TestChanged",
  "ProductChanged",
  "CapabilityChanged",
  "RequirementDeprecated",
  "AcceptanceCriterionDeprecated",
  "TestDeprecated",
  "AcceptanceCriterionMovedToRequirement",
  "TestMovedToAcceptanceCriterion",
  "WorkPackageAdded",
  "WorkPackageChanged",
  "WorkPackageDependencyAdded",
  "WorkPackageDependencyRemoved",
  "WorkPackageContextAdded",
  "WorkPackageContextRemoved",
  "DeliverableAdded",
  "DeliverableChanged",
  "DeliverableMovedToWorkPackage",
  "DeliverableCriterionAdded",
  "DeliverableCriterionRemoved",
  "DeliverableCriterionMoved",
  "DeliverableCriterionUpdated",
  "DeliverableStatusChanged",
  "WorkPackageDelivered",
  "DeliverableDeprecated",
] as const;

const baseEventSchema = z
  .object({
    format_version: z.number().int().min(1).max(EVENT_FORMAT_VERSION).optional(),
    id: eventIdSchema,
    type: z.enum(EVENT_TYPES),
    occurred_at: isoTimestamp,
    actor: actorSchema,
    source: sourceSchema.optional(),
    payload: z.unknown(),
    metadata: metadataSchema.optional(),
  })
  .strict();

export const eventSchema = z.discriminatedUnion("type", [
  baseEventSchema.extend({
    type: z.literal("ProductCreated"),
    payload: productCreatedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("CapabilityAdded"),
    payload: capabilityAddedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("FeatureAdded"),
    payload: featureAddedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("RequirementAdded"),
    payload: requirementAddedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("AcceptanceCriterionAdded"),
    payload: acceptanceCriterionAddedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("FeatureChanged"),
    payload: featureChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("RequirementChanged"),
    payload: requirementChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("AcceptanceCriterionChanged"),
    payload: acceptanceCriterionChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("FeatureMovedToCapability"),
    payload: featureMovedToCapabilityPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("RequirementMovedToFeature"),
    payload: requirementMovedToFeaturePayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("AcceptanceCriterionMovedToRequirement"),
    payload: acceptanceCriterionMovedToRequirementPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("TestMovedToAcceptanceCriterion"),
    payload: testMovedToAcceptanceCriterionPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("FeatureDeprecated"),
    payload: featureDeprecatedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("FeatureStatusChanged"),
    payload: featureStatusChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("CapabilityStatusChanged"),
    payload: capabilityStatusChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("TestCreated"),
    payload: testCreatedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("TestChanged"),
    payload: testChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("ProductChanged"),
    payload: productChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("CapabilityChanged"),
    payload: capabilityChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("RequirementDeprecated"),
    payload: requirementDeprecatedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("AcceptanceCriterionDeprecated"),
    payload: acceptanceCriterionDeprecatedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("TestDeprecated"),
    payload: testDeprecatedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("WorkPackageAdded"),
    payload: workPackageAddedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("WorkPackageChanged"),
    payload: workPackageChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("WorkPackageDependencyAdded"),
    payload: workPackageDependencyPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("WorkPackageDependencyRemoved"),
    payload: workPackageDependencyPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("WorkPackageContextAdded"),
    payload: workPackageContextPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("WorkPackageContextRemoved"),
    payload: workPackageContextPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableAdded"),
    payload: deliverableAddedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableChanged"),
    payload: deliverableChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableMovedToWorkPackage"),
    payload: deliverableMovedToWorkPackagePayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableCriterionAdded"),
    payload: deliverableCriterionAddedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableCriterionRemoved"),
    payload: deliverableCriterionRemovedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableCriterionMoved"),
    payload: deliverableCriterionMovedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableCriterionUpdated"),
    payload: deliverableCriterionUpdatedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableStatusChanged"),
    payload: deliverableStatusChangedPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("WorkPackageDelivered"),
    payload: workPackageDeliveredPayloadSchema,
  }),
  baseEventSchema.extend({
    type: z.literal("DeliverableDeprecated"),
    payload: deliverableDeprecatedPayloadSchema,
  }),
]);

function entityIdSchemaForType(entityType: EntityType) {
  switch (entityType) {
    case "product":
      return productIdSchema;
    case "capability":
      return capabilityIdSchema;
    case "feature":
      return featureIdSchema;
    case "requirement":
      return requirementIdSchema;
    case "acceptance_criterion":
      return acceptanceCriterionIdSchema;
    case "test":
      return testIdSchema;
    case "work_package":
      return workPackageIdSchema;
    case "deliverable":
      return deliverableIdSchema;
    default:
      return assertNever(entityType);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected entity type: ${JSON.stringify(value)}`);
}

export type EntityType = z.infer<typeof entityTypeSchema>;
export type ConcurrencyPrecondition = z.infer<typeof concurrencyPreconditionSchema>;
export type EventMetadata = z.infer<typeof metadataSchema>;
export type ProductCreatedEvent = z.infer<typeof eventSchema> & {
  type: "ProductCreated";
};
export type ProductEvent = z.infer<typeof eventSchema>;
export type EventType = ProductEvent["type"];

/** The event format version an event was written in: format_version, or 1 for events written before it was recorded. */
export function eventFormatVersion(event: Pick<ProductEvent, "format_version">): number {
  return event.format_version ?? 1;
}

/**
 * An event this release cannot read because a newer release wrote it: its event
 * format version is newer than this release supports, or its type is unknown.
 */
export class UnsupportedEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedEventError";
  }
}

const UPGRADE_ADVICE = "Upgrade Product Factory to work with this event store.";

/**
 * Parses an event read from a file. Before checking its shape, refuses an event
 * from a newer release with UnsupportedEventError, so the message says what is
 * not recognised and suggests upgrading rather than listing shape problems.
 * Throws ZodError for any other problem.
 */
export function parseProductEvent(raw: unknown): ProductEvent {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const { id, type, format_version: version } = raw as Record<string, unknown>;
    const name = typeof id === "string" ? `Event ${id}` : "This event";
    if (typeof version === "number" && Number.isInteger(version) && version > EVENT_FORMAT_VERSION) {
      throw new UnsupportedEventError(
        `${name} uses event format version ${version}, but this release of Product Factory supports event format versions up to ${EVENT_FORMAT_VERSION}. ${UPGRADE_ADVICE}`,
      );
    }
    if (typeof type === "string" && !(EVENT_TYPES as readonly string[]).includes(type)) {
      throw new UnsupportedEventError(`${name} has event type '${type}', which this release of Product Factory does not recognise. ${UPGRADE_ADVICE}`);
    }
  }
  return eventSchema.parse(raw, { error: zod3Messages });
}

/** "array", "null" and so on: how zod 3 named the type of a value it did not expect. */
function receivedType(value: unknown): string {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

/**
 * Zod 3's wording for the problems an event can have, kept when moving to zod 4
 * so that validate-events reports the same messages. It applies only to event
 * parsing, not to other code that uses zod. Messages written into a schema
 * take precedence over these.
 */
const zod3Messages: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case "invalid_type":
      return issue.input === undefined ? "Required" : `Expected ${issue.expected}, received ${receivedType(issue.input)}`;
    case "invalid_value":
      return issue.values.length === 1
        ? `Invalid literal value, expected ${JSON.stringify(issue.values[0])}`
        : `Invalid enum value. Expected ${issue.values.map((value) => `'${String(value)}'`).join(" | ")}, received '${String(issue.input)}'`;
    case "too_small":
    case "too_big": {
      const limit = issue.code === "too_small" ? issue.minimum : issue.maximum;
      const least = issue.code === "too_small";
      if (issue.origin === "array") return `Array must contain at ${least ? "least" : "most"} ${limit} element(s)`;
      if (issue.origin === "string") return `String must contain at ${least ? "least" : "most"} ${limit} character(s)`;
      return `Number must be ${least ? "greater" : "less"} than ${issue.inclusive ? "or equal to " : ""}${limit}`;
    }
    case "unrecognized_keys":
      return `Unrecognized key(s) in object: ${issue.keys.map((key) => `'${key}'`).join(", ")}`;
    case "invalid_format":
      return issue.format === "regex" ? "Invalid" : `Invalid ${issue.format}`;
    case "invalid_union":
      // The event schema is the only discriminated union, so its discriminator's values are the event types.
      return "note" in issue && issue.note === "No matching discriminator"
        ? `Invalid discriminator value. Expected ${eventSchema.options.map((option) => `'${option.shape.type.value}'`).join(" | ")}`
        : "Invalid input";
    default:
      return undefined;
  }
};
