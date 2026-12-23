// SPDX-License-Identifier: GPL-3.0-or-later
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { ChangeView, DeliveryEvidenceView, NodeTestStatusView } from "../../contract/projectionViewModel.js";
import type { ProjectionSnapshot, ProjectionStore } from "../projectionStore.js";
import { compareIds, ENTITY_DEPTH, INDEXED_TYPES, type EntityIndex, type IndexedEntity, type IndexedKind } from "./entityIndex.js";

/** A problem with what a tool was asked, reported to the caller as a tool error. */
export class ToolInputError extends Error {}

const entityTypeSchema = z.enum(INDEXED_TYPES as [IndexedKind, ...IndexedKind[]]);

const testStatusSchema = z.object({
  coverage: z.enum(["no_tests", "partial_coverage", "covered"]).describe("Whether the acceptance criteria beneath have tests."),
  never_run: z.boolean().describe("Tests exist beneath, but none has a result on any platform. Only when no platforms are declared."),
  platforms: z
    .array(
      z.object({
        platform: z.string(),
        status: z.enum(["all_passed", "some_passed", "none_passed", "not_applicable"]),
        total: z.number(),
        passed: z.number(),
        failed: z.number(),
        incomplete: z.number(),
        skipped: z.number(),
        needs_rerun: z.number().describe("Tests whose last result no longer counts, because they or their acceptance criterion were reworded since."),
        never_run: z.number(),
        not_applicable: z.number(),
      }),
    )
    .describe("The tests beneath, counted by their latest outcome on each platform. Platforms are never combined."),
});

const changeSchema = z.object({
  event_id: z.string(),
  event_type: z.string(),
  occurred_at: z.string(),
  actor: z.object({ type: z.string(), id: z.string() }),
  summary: z.string(),
  detail: z.string().nullable(),
});

const summaryShape = {
  id: z.string(),
  type: entityTypeSchema,
  name: z.string().nullable().describe("Products, capabilities, features, work packages and deliverables have a name."),
  description: z.string().nullable().describe("Products, capabilities, features, requirements, test scenarios and deliverables have a description; a work package's is its brief, in Markdown."),
  text: z.string().nullable().describe("Acceptance criteria have text."),
  parent_ids: z.array(z.string()).describe("The ids of the entities above this one, from the product down; for a deliverable, its work package."),
  status: z
    .string()
    .nullable()
    .describe(
      "The recorded status of a capability, feature or deliverable (not_started, in_progress or done), or a work package's status worked out from its deliverables " +
        "(not_started, in_progress, done, or delivered once recorded); null for other types.",
    ),
  status_reason: z.string().nullable(),
  test_status: testStatusSchema.nullable().describe("Worked out from current results; for a work package or deliverable, from the tests under its criteria."),
  deprecated: z.boolean(),
  deprecated_reason: z.string().nullable(),
  deprecated_by: z.string().nullable().describe("The entity whose deprecation applies: this one, or the acceptance criterion or requirement above it."),
};

const snapshotSchema = z.object({ revision: z.number(), text: z.string(), deprecated_reason: z.string().nullable() });

const evidenceSchema = z
  .object({
    commit: z.string().nullable(),
    runs: z.array(z.object({ run_id: z.string(), source: z.string().describe("local, or the source it was imported from."), platform: z.string().nullable(), commit: z.string().nullable(), dirty: z.boolean() })),
  })
  .nullable();

const workPackageDetailSchema = z.object({
  size: z.string().nullable().describe("small, medium or large."),
  evidence: evidenceSchema.describe("The commit and local test runs recorded when it was delivered; null until it is."),
  depends_on: z.array(z.string()).describe("Work packages this one depends on."),
  context: z.array(z.string()).describe("Work packages this one refers to for context."),
  out_of_date: z.boolean().describe("A criterion in one of its deliverables has changed since it was planned."),
});

const deliverableDetailSchema = z.object({
  kind: z.string().describe("criteria, task or owner_action."),
  done_when: z.string().nullable().describe("What done means, for a task or an owner action."),
  evidence: evidenceSchema.describe("The commit and local test runs recorded when it was set to done; null otherwise."),
  out_of_date: z.boolean().describe("One of its criteria has changed since it was planned."),
  criteria: z
    .array(
      z.object({
        acceptance_criterion_id: z.string(),
        change: z.string().describe("add, change, remove, none or unknown."),
        out_of_date: z.boolean(),
        starting: z.object({
          source: z.string().describe("unknown, merge_base or delivered."),
          base_branch: z.string().nullable(),
          commit: z.string().nullable(),
          deliverable_id: z.string().nullable().describe("For delivered, the delivered deliverable it starts from."),
          work_package_id: z.string().nullable(),
          criterion: snapshotSchema.nullable(),
        }),
        target: snapshotSchema,
      }),
    )
    .describe("For a criteria deliverable, the acceptance criteria it delivers."),
});

const entitySummarySchema = z.object(summaryShape);
const entityDetailSchema = z.object({
  ...summaryShape,
  child_ids: z.array(z.string()).describe("The ids of the entities directly beneath this one; for a work package, its deliverables."),
  changes: z.array(changeSchema).describe("Every event that affected this entity, newest first."),
  work_package: workPackageDetailSchema.nullable().describe("For a work package, its size, links and whether it is out of date; null otherwise."),
  deliverable: deliverableDetailSchema.nullable().describe("For a deliverable, its kind, what done means and its criteria; null otherwise."),
});

export type EntitySummary = z.infer<typeof entitySummarySchema>;
export type EntityDetail = z.infer<typeof entityDetailSchema>;

/**
 * The types that have a status, with the statuses work packages and
 * deliverables can have. Capabilities' and features' statuses are not listed
 * here, so any is accepted.
 */
const STATUSES_BY_TYPE: Partial<Record<IndexedKind, string[]>> = {
  capability: [],
  feature: [],
  work_package: ["not_started", "in_progress", "done", "delivered"],
  deliverable: ["not_started", "in_progress", "done"],
};

export const LIST_TEST_STATUSES = ["no_tests", "partial_coverage", "never_run", "all_passed", "some_passed", "none_passed"] as const;
export type ListTestStatus = (typeof LIST_TEST_STATUSES)[number];
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

const listInputSchema = z.object({
  type: entityTypeSchema.describe("The type of entity to list."),
  beneath: z.string().optional().describe("Only entities beneath this one, such as FEAT-007. It must be of a type above the type listed."),
  status: z
    .string()
    .optional()
    .describe("Only capabilities, features, work packages or deliverables with this status, such as in_delivery for a feature or delivered for a work package."),
  test_status: z
    .enum(LIST_TEST_STATUSES)
    .optional()
    .describe(
      "Only entities with this test status. no_tests and partial_coverage describe coverage; never_run means tests exist but none has run; " +
        "all_passed, some_passed and none_passed describe a platform, the one given by platform or else any.",
    ),
  platform: z.string().optional().describe("With test_status never_run, all_passed, some_passed or none_passed: the platform it must hold on, such as linux."),
  include_deprecated: z.boolean().optional().describe("Include deprecated entities. They are left out by default."),
  cursor: z.string().optional().describe("The next_cursor of the previous page, to continue from it."),
  limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`How many to return; ${DEFAULT_PAGE_SIZE} by default, at most ${MAX_PAGE_SIZE}.`),
});
export type ListEntitiesInput = z.infer<typeof listInputSchema>;

const listOutputSchema = z.object({
  entities: z.array(entitySummarySchema),
  next_cursor: z.string().nullable().describe("Pass this as cursor to get the next page; null when there are no more."),
});
export type ListEntitiesOutput = z.infer<typeof listOutputSchema>;

/** The index of a valid projection, or a ToolInputError saying why the product model cannot be read. */
export function indexOf(snapshot: ProjectionSnapshot): EntityIndex {
  if (snapshot.response.status === "ok" && snapshot.index) {
    return snapshot.index;
  }
  const errors = snapshot.response.status === "invalid" ? snapshot.response.errors : [];
  const first = errors[0];
  const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : "";
  throw new ToolInputError(`The product events are not valid, so the product model cannot be read: ${first ? `${first.path}: ${first.message}` : "unknown error"}${more}`);
}

function testStatusOf(status: NodeTestStatusView): NonNullable<EntitySummary["test_status"]> {
  return {
    coverage: status.coverage,
    never_run: status.neverRun,
    platforms: status.platforms.map((entry) => ({
      platform: entry.platform,
      status: entry.status,
      total: entry.total,
      passed: entry.passed,
      failed: entry.failed,
      incomplete: entry.incomplete,
      skipped: entry.skipped,
      needs_rerun: entry.needsRerun,
      never_run: entry.neverRun,
      not_applicable: entry.notApplicable,
    })),
  };
}

export function summarise(entity: IndexedEntity): EntitySummary {
  const view = entity.view;
  if (view.kind === "work_package" || view.kind === "deliverable") {
    return {
      id: entity.id,
      type: entity.type,
      name: view.name,
      description: view.kind === "work_package" ? view.brief : view.description,
      text: null,
      parent_ids: entity.parentIds,
      status: view.status,
      status_reason: view.kind === "deliverable" ? view.statusReason : null,
      test_status: testStatusOf(view.testStatus),
      deprecated: entity.deprecation !== null,
      deprecated_reason: entity.deprecation?.reason ?? null,
      deprecated_by: entity.deprecation?.byId ?? null,
    };
  }
  const named = view.kind === "product" || view.kind === "capability" || view.kind === "feature";
  const withStatus = view.kind === "capability" || view.kind === "feature";
  return {
    id: entity.id,
    type: entity.type,
    name: named ? view.name : null,
    description: view.kind === "acceptance_criterion" ? null : view.description,
    text: view.kind === "acceptance_criterion" ? view.text : null,
    parent_ids: entity.parentIds,
    status: withStatus ? view.status : null,
    status_reason: withStatus ? view.statusReason : null,
    test_status: testStatusOf(view.testStatus),
    deprecated: entity.deprecation !== null,
    deprecated_reason: entity.deprecation?.reason ?? null,
    deprecated_by: entity.deprecation?.byId ?? null,
  };
}

function changeOf(change: ChangeView): EntityDetail["changes"][number] {
  return {
    event_id: change.eventId,
    event_type: change.eventType,
    occurred_at: change.occurredAt,
    actor: change.actor,
    summary: change.summary,
    detail: change.detail,
  };
}

export function getEntity(index: EntityIndex, id: string): EntityDetail {
  const entity = index.byId.get(id.trim().toUpperCase());
  if (!entity) {
    throw new ToolInputError(`${id} does not exist.`);
  }
  const view = entity.view;
  return {
    ...summarise(entity),
    child_ids: entity.childIds,
    changes: view.changes.map(changeOf),
    work_package: view.kind === "work_package"
      ? { size: view.size, evidence: evidenceOf(view.evidence), depends_on: view.dependsOn, context: view.context, out_of_date: view.outOfDate }
      : null,
    deliverable: view.kind === "deliverable"
      ? {
        kind: view.deliverableKind,
        done_when: view.doneWhen,
        evidence: evidenceOf(view.evidence),
        out_of_date: view.outOfDate,
        criteria: view.criteria.map((criterion) => ({
          acceptance_criterion_id: criterion.acceptanceCriterionId,
          change: criterion.change,
          out_of_date: criterion.outOfDate,
          starting: {
            source: criterion.starting.source,
            base_branch: criterion.starting.baseBranch,
            commit: criterion.starting.commit,
            deliverable_id: criterion.starting.deliverableId,
            work_package_id: criterion.starting.workPackageId,
            criterion: criterion.starting.criterion ? snapshotOf(criterion.starting.criterion) : null,
          },
          target: snapshotOf(criterion.target),
        })),
      }
      : null,
  };
}

function evidenceOf(evidence: DeliveryEvidenceView | null) {
  return evidence
    ? { commit: evidence.commit, runs: evidence.runs.map((run) => ({ run_id: run.runId, source: run.source, platform: run.platform, commit: run.commit, dirty: run.dirty })) }
    : null;
}

function snapshotOf(snapshot: { revision: number; text: string; deprecatedReason: string | null }) {
  return { revision: snapshot.revision, text: snapshot.text, deprecated_reason: snapshot.deprecatedReason };
}

function matchesTestStatus(status: NodeTestStatusView, wanted: ListTestStatus, platform: string | undefined): boolean {
  switch (wanted) {
    case "no_tests":
    case "partial_coverage":
      return status.coverage === wanted;
    case "never_run": {
      if (status.coverage === "no_tests") {
        return false;
      }
      const notRunOn = (entry: NodeTestStatusView["platforms"][number]) => entry.total > 0 && entry.neverRun === entry.total;
      // When no test beneath has run anywhere, there is no entry for any platform, only the never-run mark.
      const notRunAnywhere = status.neverRun || status.platforms.length === 0;
      return platform
        ? notRunAnywhere || status.platforms.some((entry) => entry.platform === platform && notRunOn(entry))
        : notRunAnywhere || status.platforms.some(notRunOn);
    }
    default:
      return status.platforms.some((entry) => (!platform || entry.platform === platform) && entry.status === wanted);
  }
}

export function listEntities(index: EntityIndex, input: ListEntitiesInput): ListEntitiesOutput {
  const limit = input.limit ?? DEFAULT_PAGE_SIZE;
  let beneath: IndexedEntity | undefined;
  if (input.beneath !== undefined) {
    beneath = index.byId.get(input.beneath.trim().toUpperCase());
    if (!beneath) {
      throw new ToolInputError(`${input.beneath} does not exist.`);
    }
    if (ENTITY_DEPTH[beneath.type] >= ENTITY_DEPTH[input.type]) {
      throw new ToolInputError(`There are no ${input.type} entities beneath ${beneath.id}, which is a ${beneath.type}.`);
    }
  }
  if (input.status !== undefined && !STATUSES_BY_TYPE[input.type]) {
    throw new ToolInputError(`Only capabilities, features, work packages and deliverables have a status, so status cannot be used to list ${input.type} entities.`);
  }
  const allowed = input.status !== undefined ? STATUSES_BY_TYPE[input.type] : undefined;
  if (allowed && allowed.length > 0 && !allowed.includes(input.status!)) {
    throw new ToolInputError(`A ${input.type.replaceAll("_", " ")} cannot have status ${input.status}. Use one of: ${allowed.join(", ")}.`);
  }
  if (input.platform !== undefined && (input.test_status === undefined || input.test_status === "no_tests" || input.test_status === "partial_coverage")) {
    throw new ToolInputError("platform can only be given with test_status never_run, all_passed, some_passed or none_passed.");
  }
  if (input.cursor !== undefined && !/\d+$/.test(input.cursor)) {
    throw new ToolInputError(`${input.cursor} is not a cursor returned by list_entities.`);
  }

  const matches = index.byType.get(input.type)!.filter((entity) => {
    if (beneath && !entity.parentIds.includes(beneath.id)) return false;
    if (!input.include_deprecated && entity.deprecation) return false;
    if (input.status !== undefined && "status" in entity.view && entity.view.status !== input.status) return false;
    if (input.test_status && !("testStatus" in entity.view && matchesTestStatus(entity.view.testStatus, input.test_status, input.platform))) return false;
    if (input.cursor !== undefined && compareIds(entity.id, input.cursor.trim().toUpperCase()) <= 0) return false;
    return true;
  });
  const page = matches.slice(0, limit);
  return { entities: page.map(summarise), next_cursor: matches.length > limit ? page.at(-1)!.id : null };
}

type ToolResult = { content: Array<{ type: "text"; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };

/** Runs a tool's work, turning its result into structured content and a problem into a tool error the caller can read. */
export async function toolResult(work: () => Promise<Record<string, unknown>> | Record<string, unknown>): Promise<ToolResult> {
  try {
    const value = await work();
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  } catch (error) {
    if (error instanceof ToolInputError) {
      return { content: [{ type: "text", text: error.message }], isError: true };
    }
    throw error;
  }
}

/** The tools that read the product model. They answer from the store's projection, brought up to date first. */
export function registerQueryTools(server: McpServer, store: ProjectionStore): void {
  server.registerTool(
    "get_entity",
    {
      title: "Get an entity",
      description:
        "Returns one entity by its id: an entity of the product model, such as CAP-002, FEAT-014, REQ-031, AC-120 or TEST-245, or a work package or deliverable, such as WP-003 or DEL-012. " +
        "It gives its name, description or text, the ids of its parents and children, its recorded status, its test status on each platform, whether and why it is deprecated, and every change to it; " +
        "for a work package, also its size, links, whether it is out of date and, once delivered, the evidence; for a deliverable, its kind, what done means, the evidence when it is done and the acceptance criteria it delivers.",
      inputSchema: z.object({ id: z.string().describe("The entity's id, such as FEAT-014.") }),
      outputSchema: entityDetailSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => toolResult(async () => getEntity(indexOf(await store.current()), id)),
  );

  server.registerTool(
    "list_entities",
    {
      title: "List entities",
      description:
        "Lists the entities of one type in id order, a page at a time, optionally only those beneath a given entity or with a given status or test status. " +
        "Deprecated entities are left out unless include_deprecated is true.",
      inputSchema: listInputSchema,
      outputSchema: listOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => toolResult(async () => listEntities(indexOf(await store.current()), input)),
  );
}
