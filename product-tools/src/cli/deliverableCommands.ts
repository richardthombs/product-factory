// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, EVENT_WRITER_OPTIONS, type CommandSpec, type OptionSpec, type ParsedArgs, requiredArg, singleArg } from "./args.js";
import { commandFolders } from "./folders.js";
import {
  addDeliverableCriterion,
  changeDeliverable,
  createDeliverable,
  deprecateDeliverable,
  moveDeliverable,
  moveDeliverableCriterion,
  removeDeliverableCriterion,
  updateDeliverableCriterion,
} from "../commands/deliverables.js";
import { DELIVERABLE_STATUS_NAMES, setDeliverableStatus } from "../commands/deliverableStatus.js";
import { deliverWorkPackage } from "../commands/deliverWorkPackage.js";

/** The options every deliverable command passes on unchanged. */
function writerOptions(args: ParsedArgs) {
  return {
    actorId: singleArg(args, "actor-id"),
    actorType: singleArg(args, "actor-type") as "agent" | "human" | "system" | undefined,
    changeProposalId: singleArg(args, "change-proposal-id"),
    conversationId: singleArg(args, "conversation-id"),
    occurredAt: singleArg(args, "occurred-at"),
    ...commandFolders(singleArg(args, "events-root"), singleArg(args, "model-root")),
  };
}

/** A deliverable command: what it does, its own options, how it runs, and the lines it prints. */
function deliverableCommand<T extends { eventId: string; file: string }>(spec: {
  name: string;
  summary: string;
  details?: string;
  options: OptionSpec[];
  execute: (args: ParsedArgs) => Promise<T>;
  report: (result: T) => string[];
}): CommandSpec {
  return defineCommand({
    name: spec.name,
    summary: spec.summary,
    ...(spec.details ? { details: spec.details } : {}),
    options: [...spec.options, ...EVENT_WRITER_OPTIONS],
    execute: spec.execute,
    run: async (args) => {
      const result = await spec.execute(args);
      for (const line of [...spec.report(result), `- event: ${result.eventId}`, `- wrote: ${result.file}`]) {
        console.log(line);
      }
    },
  });
}

const DELIVERABLE: OptionSpec = { name: "deliverable", value: "ID", description: "The deliverable, such as DEL-001.", required: true };
const CRITERION: OptionSpec = { name: "acceptance-criterion", value: "ID", description: "The acceptance criterion, such as AC-001.", required: true };

export const createDeliverableCommand = deliverableCommand({
  name: "create-deliverable",
  summary: "Add a deliverable to a work package: a group of acceptance criteria, a task, or an owner action.",
  details: "Add acceptance criteria to a criteria deliverable with add-deliverable-criterion. A task or an owner action says what done means with --done-when.",
  options: [
    { name: "work-package", value: "ID", description: "The work package it belongs to, such as WP-001.", required: true },
    { name: "kind", value: "criteria|task|owner-action", description: "What it is.", required: true },
    { name: "name", value: "TEXT", description: "The deliverable's name.", required: true },
    { name: "description", value: "TEXT", description: "What it delivers.", required: true },
    { name: "done-when", value: "TEXT", description: "For a task or an owner action, what done means." },
  ],
  execute: (args) => createDeliverable({
    workPackageId: requiredArg(args, "work-package"),
    kind: requiredArg(args, "kind"),
    name: requiredArg(args, "name"),
    description: requiredArg(args, "description"),
    doneWhen: singleArg(args, "done-when"),
    ...writerOptions(args),
  }),
  report: (result) => ["Created deliverable.", `- deliverable: ${result.deliverableId}`, `- work package: ${result.workPackageId}`],
});

export const changeDeliverableCommand = deliverableCommand({
  name: "change-deliverable",
  summary: "Change a deliverable's name, description or what done means.",
  details: "Give at least one of --name, --description and --done-when. Only values that differ from the current ones are recorded.",
  options: [
    DELIVERABLE,
    { name: "name", value: "TEXT", description: "The new name." },
    { name: "description", value: "TEXT", description: "The new description." },
    { name: "done-when", value: "TEXT", description: "For a task or an owner action, the new statement of what done means." },
  ],
  execute: (args) => changeDeliverable({
    deliverableId: requiredArg(args, "deliverable"),
    name: singleArg(args, "name"),
    description: singleArg(args, "description"),
    doneWhen: singleArg(args, "done-when"),
    ...writerOptions(args),
  }),
  report: (result) => ["Changed deliverable.", `- deliverable: ${result.deliverableId}`],
});

export const moveDeliverableCommand = deliverableCommand({
  name: "move-deliverable",
  summary: "Move a deliverable, with everything in it, to another work package.",
  options: [DELIVERABLE, { name: "work-package", value: "ID", description: "The work package to move it to.", required: true }],
  execute: (args) => moveDeliverable({ deliverableId: requiredArg(args, "deliverable"), workPackageId: requiredArg(args, "work-package"), ...writerOptions(args) }),
  report: (result) => ["Moved deliverable.", `- deliverable: ${result.deliverableId}`, `- work package: ${result.workPackageId}`],
});

export const addDeliverableCriterionCommand = deliverableCommand({
  name: "add-deliverable-criterion",
  summary: "Add an acceptance criterion to a criteria deliverable, recording its current revision and text as the target.",
  details: "With --base, where the work starts from is the criterion as it was when the current branch left that branch, or nothing if it did not exist then; without it, where the work starts from is unknown. A criterion can be in only one unfinished deliverable at a time.",
  options: [DELIVERABLE, CRITERION, { name: "base", value: "BRANCH", description: "The branch the current branch left, such as main." }],
  execute: (args) => addDeliverableCriterion({
    deliverableId: requiredArg(args, "deliverable"),
    acceptanceCriterionId: requiredArg(args, "acceptance-criterion"),
    baseBranch: singleArg(args, "base"),
    ...writerOptions(args),
  }),
  report: (result) => ["Added acceptance criterion to deliverable.", `- deliverable: ${result.deliverableId}`, `- acceptance criterion: ${result.acceptanceCriterionId}`],
});

export const updateDeliverableCriterionCommand = deliverableCommand({
  name: "update-deliverable-criterion",
  summary: "Bring an acceptance criterion in a deliverable up to date: its target becomes the criterion as it is now.",
  details: "Use it when the criterion's text, or whether it is deprecated, has changed since it was planned. Where the work starts from is kept.",
  options: [CRITERION, { name: "reason", value: "TEXT", description: "Why the deliverable should now deliver the criterion as it is.", required: true }],
  execute: (args) => updateDeliverableCriterion({ acceptanceCriterionId: requiredArg(args, "acceptance-criterion"), reason: requiredArg(args, "reason"), ...writerOptions(args) }),
  report: (result) => ["Updated acceptance criterion in deliverable.", `- deliverable: ${result.deliverableId}`, `- acceptance criterion: ${result.acceptanceCriterionId}`],
});

export const removeDeliverableCriterionCommand = deliverableCommand({
  name: "remove-deliverable-criterion",
  summary: "Remove an acceptance criterion from a deliverable.",
  options: [DELIVERABLE, CRITERION],
  execute: (args) => removeDeliverableCriterion({ deliverableId: requiredArg(args, "deliverable"), acceptanceCriterionId: requiredArg(args, "acceptance-criterion"), ...writerOptions(args) }),
  report: (result) => ["Removed acceptance criterion from deliverable.", `- deliverable: ${result.deliverableId}`, `- acceptance criterion: ${result.acceptanceCriterionId}`],
});

export const moveDeliverableCriterionCommand = deliverableCommand({
  name: "move-deliverable-criterion",
  summary: "Move an acceptance criterion to another criteria deliverable, keeping what was recorded when it was added.",
  options: [{ ...DELIVERABLE, description: "The criteria deliverable to move it to." }, CRITERION],
  execute: (args) => moveDeliverableCriterion({ deliverableId: requiredArg(args, "deliverable"), acceptanceCriterionId: requiredArg(args, "acceptance-criterion"), ...writerOptions(args) }),
  report: (result) => ["Moved acceptance criterion.", `- acceptance criterion: ${result.acceptanceCriterionId}`, `- from: ${result.fromDeliverableId}`, `- to: ${result.deliverableId}`],
});

export const setDeliverableStatusCommand = deliverableCommand({
  name: "set-deliverable-status",
  summary: "Set a deliverable's status: not started, in progress or done.",
  details: "A status can move in either direction. Done records the current commit as evidence, so commit the work first. A criteria deliverable can be done only when local test runs have every test scenario under its criteria passing, with a latest local result that is a pass, not invalidated since by rewording; declared platforms and runs imported from CI do not block it. The local runs used are recorded too.",
  options: [
    DELIVERABLE,
    { name: "status", value: "not-started|in-progress|done", description: "The new status.", required: true },
    { name: "reason", value: "TEXT", description: "Why, for the history; worth giving when moving back." },
  ],
  execute: (args) => setDeliverableStatus({ deliverableId: requiredArg(args, "deliverable"), status: requiredArg(args, "status"), reason: singleArg(args, "reason"), ...writerOptions(args) }),
  report: (result) => [
    "Set deliverable status.",
    `- deliverable: ${result.deliverableId}`,
    `- status: ${DELIVERABLE_STATUS_NAMES[result.status].label}`,
    ...(result.evidence?.commit ? [`- commit: ${result.evidence.commit}`] : []),
  ],
});

export const deprecateDeliverableCommand = deliverableCommand({
  name: "deprecate-deliverable",
  summary: "Deprecate a deliverable that is no longer wanted.",
  details: "It stays in its work package, the model and its history, but no command can change it, give it a status or change its criteria. It no longer counts towards its work package's status or out-of-date state, and its criteria can be added to other deliverables.",
  options: [DELIVERABLE, { name: "reason", value: "TEXT", description: "Why it is no longer wanted.", required: true }],
  execute: (args) => deprecateDeliverable({ deliverableId: requiredArg(args, "deliverable"), reason: requiredArg(args, "reason"), ...writerOptions(args) }),
  report: (result) => ["Deprecated deliverable.", `- deliverable: ${result.deliverableId}`, `- work package: ${result.workPackageId}`],
});

export const deliverWorkPackageCommand = deliverableCommand({
  name: "deliver-work-package",
  summary: "Record a work package as delivered, which locks it and its deliverables.",
  details: "Works on any branch. Every deliverable that is not deprecated must be done, and local test runs must still show every test scenario under its criteria passing, as for done. Records the current commit and the local runs used, so commit the work first. Afterwards no command changes the work package or its deliverables, though other work packages can still depend on it or refer to it, and its criteria can be added to new deliverables.",
  options: [{ name: "work-package", value: "ID", description: "The work package, such as WP-001.", required: true }],
  execute: (args) => deliverWorkPackage({ workPackageId: requiredArg(args, "work-package"), ...writerOptions(args) }),
  report: (result) => [
    "Delivered work package.",
    `- work package: ${result.workPackageId}`,
    ...(result.evidence.commit ? [`- commit: ${result.evidence.commit}`] : []),
    ...(result.evidence.runs ?? []).map((run) => `- run: ${run.run_id}${run.platform ? ` on ${run.platform}` : ""}`),
  ],
});