<!-- Generated from /todo-events. -->
<!-- Do not edit directly. -->
<!-- To change this file, use the todo commands, such as add-todo. -->
# Todo list

## Open (4)

### TODO-001 UI pass

The UI is pretty ugly and basic as the moment. Need a style and a visual refresh.

### TODO-002 Branch / worktree management

Allow easy creation, switching and management of branches, so multiple distinct capabilities can be in-flight at any one time.

Currently the review server and the cli are launched from a clone and operate on the checkout out branch.

I want to provide a worktree-aware layer on top of the current branch-specific functionality. This layer would reside only in the review server - cli tools would still be expected to operate inside their respective checked out branches.

The server itself will become responsible for managing a group of worktrees, providing a way to switch the existing UI to show the state of any worktree or the main branch. Behind the scenes it must maintain projected state for each of the worktrees it is aware of.

The MCP tools will have to offer a way for agents to specify which worktree they want to manipulate, and they will also have to be extended so that agents can list and manage worktrees.

I see the worktrees as being a tree. main at the top, then feature branches and/or work-package branches and possibly deliverable branches below that.

So perhaps:
- main -> my-new-feature -> work package -> deliverable

### TODO-003 Built-in agent harness

An agent harness built into the UI. One persistent agent session per-branch.
Eg as I switch between branches via TODO-002, the UI gets reconnected to that agent.

### TODO-004 Test performance and workflow

1. A full test run is quite slow at the moment, taking 10 minutes to complete
2. The workflow to merge a feature branch into main appears to run the test suite twice, once to validate the PR and then again to validate main.
3. I think the release workflow is similarly impacted, meaning that when merging a PR and then releasing afterwards involves multiple test runs of what is essentially the same codebase.

## Done (0)

None.

## Dropped (0)

None.
