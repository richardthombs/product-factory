---
name: plan-work-packages
description: Turn a branch delta, the product changes on a branch compared with a base branch, into a series of Product Factory work packages with deliverables, dependencies and briefs, each delivering a meaningful chunk of functionality. Use when asked to plan, slice or break down the implementation of product changes, of a feature, or of a branch, into work packages.
---

# Plan work packages from a branch delta

A work package is a brief for one piece of delivery work. It holds deliverables: groups of acceptance criteria to build, tasks, and owner actions. This skill turns the acceptance criteria a branch adds, rewords or deprecates into work packages that can each be built, tested, marked done and delivered on their own.

Follow the repository's `AGENTS.md`: change the product only through the commands, never by editing `product-events/` or `product-model/`.

## 1. Gather the delta

1. Fetch, then report the branch's product changes:

   ```
   git fetch origin
   npx product-factory branch-delta --base origin/main --format yaml
   ```

   Name the repository's default branch in place of `main` if it differs. Read `changed_entities` for what changed and `contextual_changes` for each changed entity under its capability, feature and requirement, with its text and tests.

2. If the change being planned is already on the base branch, so the delta is empty or does not hold it, plan from the product model instead: read the feature's file in `product-model/features/`, its requirements in `product-model/requirements/` and their criteria in `product-model/acceptance-criteria/`.

3. Make the list of criteria to plan:
   - **Added** criteria: their change will be `add`.
   - **Reworded** criteria: `change`. The deliverable's planned criterion shows the old and new text.
   - **Deprecated** criteria whose behaviour exists in code: `remove`. They need the code and tests that implement them taken out, not new tests.
   - **Moved** criteria, and requirements or features whose only change is a status, a name or a move: nothing to build. Leave them out unless the move changes behaviour.

4. Leave out criteria already planned. A criterion can be in only one unfinished deliverable, that is one neither deprecated nor in a delivered work package. Look for its id in `product-model/work-packages/*.yaml`. A criterion only in a delivered work package can be planned again.

5. Read the code the criteria touch before grouping, so the grouping follows how the code is built. Note what already exists and can be reused.

## 2. Group the criteria

Each work package should deliver something a person can see working and that its tests can prove: a meaningful chunk of functionality, not a layer of code. Apply these strategies in order.

### Start with the smallest working slice
Make the first work package the thinnest path that works from end to end: the data worked out, served and shown, for the core case. Later work packages widen it. A first package that only builds plumbing, with nothing to see, is too thin; one that builds every variation is too thick.

### Slice by behaviour, not by layer
Keep the domain logic, command, server and UI for one behaviour together. Never make one work package for "the model", another for "the API" and another for "the UI": none of them could be shown working or marked done by its tests.

### Let requirements suggest the boundaries
A requirement usually describes one behaviour, so it is a good first guess for a work package or a deliverable. Then adjust:
- **Merge** small requirements that touch the same code and are pointless apart, as two deliverables in one work package.
- **Split** a large requirement where its criteria fall into independent behaviours, such as the core case and its edge cases.
- **Keep a criterion whole.** Never split one criterion across work packages; if it seems to need splitting, it is two criteria, and the product owner should decide.

### Keep code that changes together in one package
Criteria that change the same function or component belong together, so two work packages do not edit the same code at once and conflict.

### Separate what can run in parallel
When two behaviours depend only on the first slice, make them separate work packages, so they can be built in either order or at the same time. Record each one's dependency on the slice, not on each other.

### Put cross-cutting and risky work where it is needed
- A foundation several packages need, such as a new event type or a shared domain function, goes in the first package that needs it, not a package of its own, unless it is large and the other packages cannot start without it.
- Put the riskiest or least understood behaviour early, so problems show up before much is built on it.
- Live updates, performance and similar concerns that apply to everything go after the behaviour they apply to.

### Size each package
Use `small`, `medium` or `large`. A package should be one focused session of work and one or a few commits. Split anything bigger than `large`. A package of one tiny criterion is too small unless it stands alone; fold it into a neighbour.

### Finish with documentation and the product owner
End a feature's plan with a small work package holding:
- a `task` to document the behaviour, for example in the README, with `--done-when` saying what the docs must cover;
- an `owner-action` for the product owner to try it, with `--done-when` such as "The product owner has tried X and said whether it works or what to change".

It depends on every work package before it.

### Removals
Plan `remove` criteria with the behaviour that replaces them, in the same deliverable as the new criterion, so the old code is removed when the new code arrives. A removal with nothing replacing it can have its own small package.

### Check the result
- Every criterion from step 1 is in exactly one deliverable.
- Each work package could be shown working once its dependencies are delivered.
- The dependencies form no loop, and nothing depends on a package only for background: use a context link for that.
- No package is far larger than the rest.

## 3. Write the briefs

A brief is Markdown, for whoever builds the work package. Keep it short and specific:

- First line: what the package delivers, and which requirement ids it covers.
- A bullet per behaviour, in bold, citing the criterion ids it satisfies (for example "(AC-381)").
- What to reuse, naming functions, modules or components, and what to leave unchanged.
- Decisions the criteria leave open that the builder needs, such as which branch to compare with. Make the smallest decision that unblocks the work; do not prescribe working practices.
- Known gaps in the existing code that the package must fill.
- A last line saying what later packages will add, so the builder does not build it early.

Name a work package by what it delivers ("Before and after on the delta page"), not by how it is built ("Add a TextDifference component"). Name a deliverable briefly ("Before and after"), and give it a one-sentence description.

## 4. Show the plan before recording it

Show the product owner a table of the proposed work packages, with name, size, what each builds, its criteria and its dependencies, and list the decisions made in the briefs. Record it only after they agree, or after they asked for the work packages to be created without review.

## 5. Record the plan

Record on the branch that holds, or will hold, the change, not on the default branch. Write each brief to a file: on Windows, `npx` cuts an argument off at its first line break.

```
npx product-factory create-work-package --name "<name>" --size medium --brief-file brief.md
npx product-factory create-deliverable --work-package WP-nnn --kind criteria --name "<name>" --description "<one sentence>"
npx product-factory add-deliverable-criterion --deliverable DEL-nnn --acceptance-criterion AC-nnn --base origin/main
npx product-factory create-deliverable --work-package WP-nnn --kind task --name "<name>" --description "<one sentence>" --done-when "<what done means>"
npx product-factory add-work-package-dependency --work-package WP-nnn --depends-on WP-mmm
npx product-factory add-work-package-context --work-package WP-nnn --context WP-mmm
```

- Use the ids each command prints; never invent them.
- `--base` records where each criterion's work starts from. Use the base branch the branch left.
- Add a dependency when a package cannot be built or tested without another's code. Add a context link when an earlier package, delivered or not, holds a design or code the builder should read.
- Pass the repository's usual actor options, such as `--actor-id`, on every command.

Then check and commit:

```
npm run rebuild
npx product-factory check --base origin/main
```

Read the generated files in `product-model/work-packages/` to confirm each package has the intended criteria, deliverables, dependencies and context. Commit the events and model together, with a message naming the packages and the requirements each covers.

## 6. Report

Tell the product owner the ids created, which packages can run in parallel, the decisions in the briefs worth checking, and what is still open, such as criteria without test scenarios or a feature status to change.
