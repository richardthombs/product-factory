# FEAT-046 implementation plan: Record work packages

This plan delivers FEAT-046 in five work packages. It is written in the shape agreed for CAP-007, so that it tries out the idea before the tooling exists:

- a **work package** is a brief for one piece of delivery work, handed to one person or agent;
- it holds **deliverables** of three kinds: **criteria** (a group of acceptance-criterion changes, by default one requirement's), **tasks** (work with no specification, with what "done" means) and **owner actions** (only a person can do them);
- work packages **depend on** each other, and **refer to** each other for context instead of repeating shared design;
- each criterion is recorded with its starting and target revisions. Tests are written during delivery, so they are not part of the scope.

Once WP-1 and WP-2 are built, this plan can be recorded with the commands they add.

**Progress:** all five work packages are delivered: WP-1 (TEST-387 to TEST-393), WP-2 (TEST-394 to TEST-403), WP-3 (TEST-404 to TEST-409), WP-4 (TEST-410 to TEST-412) and WP-5 (TEST-413 and TEST-414). FEAT-046 is implemented. AC-363 is still not planned, so FEAT-046 shows partial coverage until the status feature lets it be built.

## Scope

FEAT-046 has 8 requirements (REQ-123 to REQ-130) and 29 acceptance criteria (AC-350 to AC-378). Every criterion is new on this branch: it does not exist on `main`, so its starting revision is **none**, and its target is **revision 1**, except AC-371, reworded at **revision 2**.

**Not planned:** AC-363 (take the starting revision from the most recently delivered deliverable). Nothing can be delivered until the status feature exists, so it cannot be built or tested yet. It waits for that feature.

## Delivery method

As in `docs/cap006_implementation_plan.md`, "How every part is delivered", with two changes the owner asked for:

- work continues on the spec branch, `plan-delivery-of-product-changes`, one commit per work package;
- no pull request is opened.

## Specification change: out of date means the text or deprecation changed

A criterion's revision also goes up when a test scenario is created under it or moved to or from it, and when it moves to another requirement. Tests are written during delivery, so comparing revisions would mark every criterion out of date as soon as delivery started.

**Decided:** FEAT-046 compares what the code implements, the criterion's **text and whether it is deprecated**, not its revision number. The revision is still recorded, for tracing. REQ-128 and AC-371 were reworded to say so.

**Open question, not decided:** whether a revision should count only changes to an entity's own content, so that moving it, or adding or moving anything beneath it, leaves it unchanged. That would touch REQ-019, REQ-020 and REQ-029 and every revision in the model, and needs a precondition on an entity's parent so that concurrent moves still conflict. FEAT-046 does not depend on the answer.

## Work packages

| WP | Name | Size | Depends on | Context | Criteria |
|---|---|---|---|---|---|
| WP-1 | Work packages and links | medium | none | none | 7 |
| WP-2 | Deliverables and their criteria | large | WP-1 | WP-1 | 10 |
| WP-3 | Keeping criteria current | medium | WP-2 | WP-1, WP-2 | 6 |
| WP-4 | Reading work packages | medium | WP-2 | WP-1 | 3 |
| WP-5 | Reconciling work package events | small | WP-2 | WP-1 | 2 |

WP-3, WP-4 and WP-5 depend only on WP-2, so they can be delivered in any order after it.

---

### WP-1 Work packages and links

**Size:** medium. **Depends on:** none.

**Brief.** Introduce work packages as a new kind of entity, recorded by events in `product-events/` like the product model and kept separate from its tree. This package lays down the shared design that the others refer to:

- **Entity types.** `work_package` (and, in WP-2, `deliverable`) join the entity types, so they have revisions and concurrency preconditions like every other entity. Their events never touch a product entity's revision: planning must not make the specification look changed.
- **Ids.** `WP-nnn` and `DEL-nnn`, allocated like the others.
- **One event per command.** `create-work-package` writes `WorkPackageAdded`; `change-work-package` writes `WorkPackageChanged`; `add-` and `remove-work-package-dependency` write `WorkPackageDependencyAdded` and `WorkPackageDependencyRemoved`; `add-` and `remove-work-package-context` write `WorkPackageContextAdded` and `WorkPackageContextRemoved`. Each records a precondition on the work package it changes.
- **Rules are checked twice:** by the command, with a message for people, and by `validate-events`, so an event written another way cannot break them (unknown ids, a link to itself, a link added twice or removed when absent, and dependency loops).
- **Model.** Each work package gets a file, `product-model/work-packages/WP-nnn-<name>.yaml`, holding its size, revision, links and brief. WP-2 adds its deliverables.
- **Other readers.** `branch-delta` and the review UI's change history accept the new events and ignore them for now; FEAT-047 and FEAT-048 will show them.
- **MCP.** The new commands join `CHANGE_COMMANDS`, so MCP offers them as tools with no other change.

**Deliverables**

1. **Criteria: REQ-123 Work packages** — AC-350, AC-351, AC-352 (each none → revision 1).
2. **Criteria: REQ-124 Links between work packages** — AC-353, AC-354, AC-355, AC-356 (each none → revision 1).
3. **Task: room for new entity types.** Done when: the new event types are in the schema, validation, replay and model; `branch-delta` and the review UI accept them; the sample event store and the compatibility fixture commands write every new event type (TEST-195 and TEST-198 check every type is covered); the npm scripts and the MCP tool test include the new commands.
4. **Task: documentation.** Done when: `product-tools/README.md` and this repository's `AGENTS.md` (outside the block `init` writes) describe the commands. The block `init` writes is updated once, in WP-5, when the commands are complete.

### WP-2 Deliverables and their criteria

**Size:** large. **Depends on:** WP-1. **Context:** WP-1.

**Brief.** Add deliverables to work packages, and acceptance criteria to criteria deliverables. A criterion is recorded with its target (its current revision and text, and whether it is deprecated) and its starting point. Without a base branch, the starting point is unknown (AC-364); WP-3 adds the base branch. A criterion may be in only one unfinished deliverable; until the status feature exists, every deliverable is unfinished. Moving a criterion keeps what was recorded.

- **Commands:** `create-deliverable`, `change-deliverable` and `move-deliverable`; `add-deliverable-criterion`, `remove-deliverable-criterion` and `move-deliverable-criterion`. One event each.
- **Revisions:** deliverable events change the deliverable's revision, never the work package's or the criterion's, so two branches adding deliverables to one work package, or planning different criteria, do not conflict.
- **Change shown:** to be removed when the target is deprecated; otherwise unknown until WP-3 records starting points.

**Deliverables**

1. **Criteria: REQ-125 Deliverables** — AC-357, AC-358, AC-359.
2. **Criteria: REQ-126 Criteria in deliverables** — AC-360, AC-364, AC-365, AC-366, AC-367, AC-368, AC-369. AC-361 and AC-362 are in WP-3; AC-363 is not planned.
3. **Task: model and readers.** Done when: deliverables and their criteria appear in the work package file; the sample store and fixture write the new event types.

### WP-3 Keeping criteria current

**Size:** medium. **Depends on:** WP-2. **Context:** WP-1, WP-2.

**Brief.** Record the starting point from a base branch, when one is named, as the criterion was at the **merge-base** of the current branch and the base branch: the version this branch's code is built on. The events at the merge-base are the working tree's events whose files exist at that commit, so no events need reading from Git, as for the branch delta page (FEAT-048). The starting point also records the base branch and merge-base commit, for tracing only. The change shown becomes `add` (not at the merge-base), `change` (text differs), `remove` (target deprecated), `none` (start and target match) or `unknown` (no starting point). Show a criterion, its deliverable and its work package as out of date when the criterion's text or deprecation no longer matches the recorded target, and let a criterion be updated to its current state with a reason.

**Deliverables**

1. **Criteria: REQ-126 Starting point from a base branch** — AC-361, AC-362 (each none → revision 2, reworded to name the merge-base).
2. **Criteria: REQ-127 Updating to a newer revision** — AC-370, AC-371 (AC-371 none → revision 2).
3. **Criteria: REQ-128 Out of date** — AC-372, AC-373.

### WP-4 Reading work packages

**Size:** medium. **Depends on:** WP-2. **Context:** WP-1.

**Brief.** Complete the work package file, and let MCP `get_entity` and `list_entities` return work packages and deliverables. MCP's view of entities is built from the review UI's view model, which knows only the product tree, so work packages need their own place in it, outside the tree.

**Deliverables**

1. **Criteria: REQ-129 Reading work packages** — AC-374, AC-375, AC-376.

### WP-5 Reconciling work package events

**Size:** small. **Depends on:** WP-2. **Context:** WP-1.

**Brief.** Work package events already record preconditions (WP-1, WP-2), so a work package or deliverable changed on both branches conflicts like any entity (AC-378). A criterion put into a different unfinished deliverable on each branch breaks a rule rather than a precondition, so reconcile must also check the rules when it applies the branch's events on top of the base branch (AC-377).

**Deliverables**

1. **Criteria: REQ-130 Reconciling** — AC-377, AC-378.
2. **Task: finish the feature.** Done when: the block `init` writes lists the new commands; FEAT-046 is set to `implemented`.
