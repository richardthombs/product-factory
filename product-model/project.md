<!-- Generated from /product-events. -->
<!-- Do not edit directly. -->
<!-- To change this file, add or modify product events. -->
# Product Factory

Event-sourced product knowledge system for agent-driven software delivery.

# Summary

- Product ID: PROD-001
- Capabilities: 3
- Features: 19
- Requirements: 34
- Acceptance Criteria: 68
- Tests: 70
- Projected from events: 232
- Last event: EVT-20261219-0106 @ 2026-12-19T15:38:07.350Z

# Capabilities

## CAP-001 — Manage product model structure

Enables users to define and extend the core structure of the product model.

### FEAT-001 — Create initial product

Creates the first product record in an empty event store.

Requirements:

- **REQ-001**: The system shall create an initial product record when the event store is empty.
  - Acceptance criteria:
    - **AC-001**: Given an empty event store, when the create-product command is run, then a ProductCreated event is written and the product model is rebuilt. `TEST-001`.

### FEAT-002 — Create capability

Adds a new capability to an existing product model.

Requirements:

- **REQ-002**: The system shall create a capability under an existing product model.
  - Acceptance criteria:
    - **AC-002**: Given an existing product model, when the create-capability command is run, then a CapabilityAdded event is written and the product model is rebuilt. `TEST-002`.

### FEAT-003 — Create feature with requirements and acceptance criteria

Adds a feature, requirement, and one or more acceptance criteria under an existing capability.

Requirements:

- **REQ-003**: The system shall create a feature, a linked requirement, and one or more linked acceptance criteria for an existing capability.
  - Acceptance criteria:
    - **AC-003**: Given an existing capability, when the create-feature command is run with one acceptance criterion, then the system writes FeatureAdded, RequirementAdded, and AcceptanceCriterionAdded events and rebuilds the model. `TEST-003`.
    - **AC-004**: Given an existing capability, when the create-feature command is run with multiple acceptance criterion texts, then the system creates one acceptance criterion event for each text. `TEST-004`.

### FEAT-008 — Create requirement

Adds a requirement and one or more acceptance criteria to an existing feature.

Requirements:

- **REQ-008**: The system shall create a requirement under an existing feature and attach one or more acceptance criteria to it.
  - Acceptance criteria:
    - **AC-010**: Given an existing feature, when the create-requirement helper is run, then the system writes a RequirementAdded event and one AcceptanceCriterionAdded event per acceptance criterion and rebuilds the model. `TEST-010`.
    - **AC-011**: Given an existing feature, when the create-requirement helper is run with multiple acceptance criteria, then the new requirement is projected under the feature with all created acceptance criteria. `TEST-011`.

### FEAT-009 — Change existing requirements and acceptance criteria

Updates existing requirement and acceptance criterion definitions incrementally as the product evolves.

Requirements:

- **REQ-009**: The system shall provide helpers to change existing requirements and acceptance criteria without rewriting accepted history.
  - Acceptance criteria:
    - **AC-012**: Given an existing requirement, when the change-requirement helper is run with a new description, then the system records a RequirementChanged event and projects the updated requirement description. `TEST-013`.
    - **AC-013**: Given an existing acceptance criterion, when the change-acceptance-criterion helper is run with new text, then the system records an AcceptanceCriterionChanged event and projects the updated acceptance criterion text. `TEST-014`.

### FEAT-010 — Reshape feature structure

Moves and deprecates existing features while preserving append-only product history.

Requirements:

- **REQ-010**: The system shall support moving an existing feature to another capability and deprecating an existing feature without deleting its history.
  - Acceptance criteria:
    - **AC-014**: Given an existing feature and a target capability, when the move-feature helper is run, then the system records a FeatureMovedToCapability event and projects the feature under the target capability. `TEST-015`.
    - **AC-015**: Given an existing feature, when the deprecate-feature helper is run with a reason, then the system records a FeatureDeprecated event and projects the feature as deprecated with its deprecation reason. `TEST-016`.

### FEAT-011 — Track capability and feature readiness

Represents capability and feature status transitions for planning and delivery workflow.

Requirements:

- **REQ-011**: The system shall record capability and feature status changes and project the resulting readiness metadata.
  - Acceptance criteria:
    - **AC-016**: Given an existing feature, when the set-feature-status helper is run with a new status, then the system records a FeatureStatusChanged event and projects the updated feature readiness state. `TEST-017`.
    - **AC-017**: Given an existing capability, when the set-capability-status helper is run with a new status, then the system records a CapabilityStatusChanged event and projects the updated capability readiness state. `TEST-018`.

### FEAT-014 — Change existing feature descriptions

Updates existing feature descriptions incrementally as the product evolves.

Requirements:

- **REQ-016**: The system shall provide a helper to change an existing feature description without rewriting accepted history.
  - Acceptance criteria:
    - **AC-026**: Given an existing feature, when the change-feature helper is run with a new description, then the system records a FeatureChanged event and projects the updated feature description. `TEST-029`.

## CAP-002 — Validate and project product model

Enables users to validate product events and regenerate the current-state product model.

### FEAT-004 — Validate product events

Validates the product event stream against schemas and repository rules.

Requirements:

- **REQ-004**: The system shall validate product event files against schemas and repository-level consistency rules.
  - Acceptance criteria:
    - **AC-005**: Given a set of product event files, when validate-events is run, then the system reports schema or reference errors and succeeds only when the event stream is valid. `TEST-005`.

- **REQ-019**: The system shall validate optional concurrency metadata for product events, including entity-specific revision and last-entity-event preconditions.
  - Acceptance criteria:
    - **AC-032**: Given concurrency preconditions that reference existing entities and prior events affecting those same entities, when validate-events is run, then the event stream is accepted as valid structured concurrency metadata. `TEST-036`.
    - **AC-033**: Given concurrency preconditions that reference missing entities or last-event ids that did not affect the referenced entity, when validate-events is run, then it reports validation errors. `TEST-037`.

### FEAT-005 — Project current-state product model

Projects accepted product events into generated YAML that represents the current product state.

Requirements:

- **REQ-005**: The system shall deterministically project accepted product events into generated YAML documentation of current state.
  - Acceptance criteria:
    - **AC-006**: Given a valid event stream, when project-model is run, then the system generates deterministic YAML files for the product, capabilities, features, requirements, acceptance criteria, and indexes. `TEST-006`, `TEST-008`.

- **REQ-020**: The system shall derive deterministic entity revisions and last affecting event ids during replay and projection for accepted entities.
  - Acceptance criteria:
    - **AC-034**: Given accepted events affecting capabilities, features, requirements, acceptance criteria, or tests, when project-model is run, then the projected model includes deterministic derived revision metadata for those entities. `TEST-030`.

### FEAT-006 — Rebuild product model

Validates events and regenerates the product model in one command.

Requirements:

- **REQ-006**: The system shall provide a rebuild command that validates events and regenerates the product model.
  - Acceptance criteria:
    - **AC-007**: Given a valid event stream, when rebuild is run, then the system validates events and regenerates the product model successfully. `TEST-012`.

### FEAT-007 — Create tests for acceptance criteria

Creates test artifacts for acceptance criteria using filename and test name, and annotates tests with AC ids.

Requirements:

- **REQ-007**: The system shall provide a create-test helper that annotates tests with acceptance criterion ids and records test artifacts with test id, file path, and test name.
  - Acceptance criteria:
    - **AC-008**: Given one or more acceptance criterion ids, a test file, and a test name, when the create-test helper is run, then the test is annotated with the acceptance criterion ids and one TestCreated event is recorded for each id. `TEST-009`.
    - **AC-009**: Given created tests and acceptance criteria, when project-model is run, then the generated model includes test ids under the relevant acceptance criteria and projects each test artifact with file path and test name. `TEST-007`.

### FEAT-012 — Report branch delta

Reports the net product delta between a working branch and a base branch.

Requirements:

- **REQ-012**: The system shall compare the current branch against a base branch and report the product events unique to the current branch.
  - Acceptance criteria:
    - **AC-018**: Given a working branch with product events not contained in the base branch, when the branch-delta helper is run, then it reports the branch-only product events relative to the base branch. `TEST-019`.
    - **AC-019**: Given a base branch that cannot be resolved, when the branch-delta helper is run, then it fails instead of emitting a trusted branch-delta report. `TEST-020`.

- **REQ-013**: The system shall summarize net changed product entities and inferred change categories in the branch-delta report relative to the base branch.
  - Acceptance criteria:
    - **AC-020**: Given branch-only product events affecting capabilities, features, requirements, acceptance criteria, or tests, when the branch-delta helper is run, then it reports changed entities grouped by entity type and change kind based on their net difference from the base branch. `TEST-021`.
    - **AC-021**: Given entities that are added and then further refined only on the working branch, when the branch-delta helper is run, then it reports them as added and infers change categories from the net branch delta rather than intermediate branch-only churn. `TEST-022`.

- **REQ-014**: The system shall report impacted product entities and write standard branch-delta artifacts for the current branch based on the net branch delta.
  - Acceptance criteria:
    - **AC-022**: Given net changed entities in the branch delta, when the branch-delta helper is run, then it reports the impacted capabilities, features, requirements, acceptance criteria, and tests related to those changes. `TEST-023`, `TEST-024`.
    - **AC-023**: Given a working branch and base branch, when the branch-delta helper is run without a custom output path, then it writes branch-delta/branch-delta.yaml and branch-delta/branch-delta.md as gitignored branch-local artifacts, and the markdown presents changed entities in parent context with explicit change labels. `TEST-025`, `TEST-026`.

### FEAT-013 — Derive work packages from branch delta

Derives deterministic implementation work packages from the net branch-delta report.

Requirements:

- **REQ-015**: The system shall derive deterministic work-package proposals from the net branch delta by grouping net changed scope into coherent implementation slices.
  - Acceptance criteria:
    - **AC-024**: Given a net branch delta with changed entities under one feature, when the derive-work-packages helper is run, then it emits a work-package proposal that groups that net changed scope under that feature. `TEST-027`.
    - **AC-025**: Given a net branch delta with changed entities, when the derive-work-packages helper is run, then each derived work package includes its scoped capability, feature, requirement, acceptance-criterion, and test ids together with rationale and dependency information for that net changed scope. `TEST-028`.

### FEAT-015 — Reconcile branch-only events

Replays branch-only product events against the latest accepted entity state and reports stale or conflicting proposals before merge.

Requirements:

- **REQ-017**: The system shall reconcile branch-only product events against the latest accepted entity revisions on a chosen base branch.
  - Acceptance criteria:
    - **AC-027**: Given branch-only events whose concurrency preconditions match the latest accepted state, when the reconcile-events helper is run against a base branch, then it exits successfully without writing reconciliation artifacts and without producing stdout or stderr. `TEST-031`, `TEST-038`.
    - **AC-028**: Given a branch-only event whose expected entity revision or expected last entity event id no longer matches the latest accepted state for that same entity, when reconcile-events is run, then it reports a reconciliation conflict and fails. `TEST-032`.
    - **AC-029**: Given an unrelated accepted event for another entity, when reconcile-events compares expected_last_entity_event_id for a branch event, then it compares only against the most recent accepted event that affected the referenced entity. `TEST-033`.

- **REQ-018**: The system shall write standard reconciliation artifacts and support merge-gate enforcement for stale branch proposals.
  - Acceptance criteria:
    - **AC-030**: Given reconcile-events finds reconciliation conflicts and is run without a custom output path, when it completes, then it writes branch-delta/reconciliation.yaml and branch-delta/reconciliation.md as gitignored branch-local artifacts. `TEST-034`, `TEST-039`.
    - **AC-031**: Given reconciliation against the latest target branch fails, when reconcile-events is run in local workflow or CI, then it exits non-zero so merge gating can block acceptance. `TEST-035`.

- **REQ-034**: The system shall reconcile a branch by replaying every accepted base-branch event first and then applying the branch-only events, in replay order, on top of that state.
  - Acceptance criteria:
    - **AC-068**: Given a branch-only event dated earlier than an accepted base-branch event, when reconcile-events is run, then the base-branch event is applied before the branch-only event. `TEST-070`.

### FEAT-019 — Order product events deterministically (implemented)

Gives every product event a timestamp and a position in replay order that do not depend on clock skew, command timing or time zones.
Status reason: Commands share one non-regressing UTC timestamp per command; replay orders by instant then numeric sequence; non-UTC timestamps rejected.


Requirements:

- **REQ-031**: The system shall timestamp events written by product-tools commands so that they are never ordered before existing history.
  - Acceptance criteria:
    - **AC-060**: Given a command that writes several events, when it runs without an explicit occurred-at value, then all of its events share one UTC timestamp and replay in the order of their sequence numbers. `TEST-062`.
    - **AC-061**: Given the latest event in the store is dated later than the current time, when a command writes an event without an explicit occurred-at value, then the new event is dated no earlier than that latest event. `TEST-063`.
    - **AC-062**: Given events just written by create-feature, create-requirement or create-test, when another command immediately changes an entity those events created or linked to, then the change succeeds. `TEST-064`.
    - **AC-063**: Given an explicit UTC occurred-at value, when a command writes events, then every event it writes uses that timestamp unchanged. `TEST-065`.

- **REQ-032**: The system shall replay product events ordered by occurred_at as a point in time and then by event id, comparing sequence numbers numerically, wherever events are validated, projected, compared or reconciled.
  - Acceptance criteria:
    - **AC-064**: Given two events on the same day with the same timestamp whose sequence numbers have different numbers of digits, such as EVT-20260601-9999 and EVT-20260601-10000, when they are replayed, then the event with the lower sequence number is applied first. `TEST-066`.
    - **AC-065**: Given events whose ids are not in the same order as their timestamps, when they are validated or projected, then they are replayed in timestamp order regardless of their file names or ids. `TEST-067`.

- **REQ-033**: The system shall accept only UTC timestamps, written with a trailing Z, as occurred_at values.
  - Acceptance criteria:
    - **AC-066**: Given an event file whose occurred_at has a time zone offset other than Z or has no time zone, when validate-events is run, then it reports a validation error for that event. `TEST-068`.
    - **AC-067**: Given an occurred-at option that is not a UTC timestamp ending in Z, when any product-tools command is run with it, then the command fails without writing any events. `TEST-069`.

## CAP-003 — Review product model (shaping)

Enables users to browse and review the current product model in a web-based UI that stays up to date as product events are appended.
Status reason: Proposed on feature/model-review-ui; scope and first features are under review.


### FEAT-016 — Browse product model in a web UI (implemented)

Serves a React web UI that presents the product model projected from the current branch's product events.
Status reason: Navigation tree default expansion and selection reveal implemented; all acceptance criteria have linked tests.


Requirements:

- **REQ-021**: The system shall serve a local web UI that presents the product model projected in memory from the current working tree's product events, from the product down to tests.
  - Acceptance criteria:
    - **AC-035**: Given a valid event stream on the current branch, when the user opens the review UI, then it shows the product with its capabilities, features, requirements, acceptance criteria and linked tests in their hierarchy. `TEST-040`, `TEST-041`, `TEST-043`.
    - **AC-036**: Given an entity shown in the review UI, when the user selects it, then the UI shows its details, including its status, derived revision and last affecting event id. `TEST-044`, `TEST-045`.
    - **AC-037**: Given acceptance criteria that have no linked tests, when the user views them in the review UI, then they are visibly marked as untested. `TEST-046`.
    - **AC-038**: Given product events that have not yet been projected into product-model/, when the review UI loads, then it presents the state projected from the events rather than from the generated files. `TEST-042`.

- **REQ-022**: The system shall implement the review UI as React components that render from a serialised projection document and do not depend on the event store, file system or server.
  - Acceptance criteria:
    - **AC-039**: Given a serialised projection document, when the review UI components are rendered in isolation, then they display the product model without access to the event store, file system or server. `TEST-047`, `TEST-048`, `TEST-049`.

- **REQ-027**: The system shall show the selected entity in the review UI details panel together with all of its descendants, down to tests.
  - Acceptance criteria:
    - **AC-051**: Given a selected entity that has descendants, when the details panel is shown, then it presents the entity followed by all of its descendants as a document with their complete text, without indentation, using headings and spacing to show each level. `TEST-050`, `TEST-059`.
    - **AC-052**: Given the details panel shows the tree below the selected entity, when the user selects a descendant in it, then that descendant becomes the selected entity. `TEST-051`.

- **REQ-028**: The system shall explain status and test-coverage labels in the review UI with tooltips, and display all labels in sentence case.
  - Acceptance criteria:
    - **AC-053**: Given a status or Untested label in the review UI, when the user hovers over or focuses on it, then a tooltip explains what the label means. `TEST-052`.
    - **AC-054**: Given capabilities, features and untested acceptance criteria, when they are displayed in the review UI, then every capability and feature shows its status label, including the default Active status, and all labels are in sentence case, such as "Active", "In delivery", "Shaping" and "Untested". `TEST-053`.
    - **AC-055**: Given a projection view model, when it is built from the event store, then it includes a description of every capability and feature status so that the renderer does not hard-code their meanings. `TEST-054`.

- **REQ-029**: The system shall show a changelog for the selected entity in the review UI, listing every event that affected it.
  - Acceptance criteria:
    - **AC-056**: Given a selected entity, when the details panel is shown, then it lists each event that affected the entity, newest first, with its event id, time, actor and a description of the change. `TEST-055`, `TEST-056`.
    - **AC-057**: Given an entity with derived revision N, when its changelog is shown, then it contains exactly N entries and the newest entry is the entity's last affecting event. `TEST-057`, `TEST-058`.

- **REQ-030**: The system shall open the review UI navigation tree with capabilities expanded and features collapsed, and reveal the selected entity in the tree.
  - Acceptance criteria:
    - **AC-058**: Given the review UI has just loaded, when the navigation tree is shown, then each capability is expanded to show its features and each feature is collapsed so its requirements are hidden. `TEST-060`.
    - **AC-059**: Given an entity hidden inside a collapsed part of the navigation tree, when the user selects it, for example from the details panel, then the tree expands its ancestors so the selected entity is visible. `TEST-061`.

### FEAT-017 — Publish event notifications (defining)

Publishes a notification over a local, per-repository IPC channel (a named pipe on Windows, a Unix domain socket on macOS and Linux) whenever product events are appended, so subscribed processes can react without watching the file system.
Status reason: Proposed on feature/model-review-ui; requirements and acceptance criteria are under review.


Requirements:

- **REQ-023**: The system shall publish a notification identifying the appended event ids over the repository's local IPC channel whenever a product-tools command appends events to the event store.
  - Acceptance criteria:
    - **AC-040**: Given a subscriber connected to the notification hub, when a command appends one or more events, then after the events have been written the subscriber receives one notification as a single line of JSON containing a schema version, the repository root and the appended event ids.
    - **AC-041**: Given no notification hub is listening on the repository's channel, when a command appends events, then the command succeeds without reporting an error and waits no more than 200 milliseconds for the channel.
    - **AC-042**: Given a command that fails and removes the events it wrote, when it finishes, then no event notification is published.

- **REQ-025**: The system shall derive the IPC channel address from the repository root, using a named pipe on Windows and a Unix domain socket on macOS and Linux, so that each clone and worktree has its own channel.
  - Acceptance criteria:
    - **AC-046**: Given the tools run on Windows, macOS or Linux, when the channel address is derived for a repository root, then it is a named pipe on Windows and a Unix domain socket path of at most 100 characters on macOS and Linux, and the same root always yields the same address.
    - **AC-047**: Given two clones or worktrees of the repository, when events are appended in one of them, then subscribers on the other's channel receive no notification.
    - **AC-048**: Given a Unix domain socket file left behind by a hub that has exited, when a new hub starts for the same repository, then it removes the stale file and listens successfully.

- **REQ-026**: The system shall provide a notification hub that accepts publisher and subscriber connections on the repository's channel and forwards each published notification to every connected subscriber.
  - Acceptance criteria:
    - **AC-049**: Given two subscribers connected to the notification hub, when a publisher sends a notification, then both subscribers receive it.
    - **AC-050**: Given a notification hub already listening on a repository's channel, when a second hub attempts to start for the same repository, then it reports that the channel is in use and the running hub is unaffected.

### FEAT-018 — Live-update the review UI (defining)

Updates the review UI when product events are appended, without a page reload.
Status reason: Proposed on feature/model-review-ui; requirements and acceptance criteria are under review.


Requirements:

- **REQ-024**: The system shall re-project the product model and push the updated projection to connected review UI clients when an event notification is received.
  - Acceptance criteria:
    - **AC-043**: Given the review UI is open, when a command appends an event, then the UI shows the updated projection within two seconds without a page reload.
    - **AC-044**: Given the review UI is open, when appended events make the event stream invalid, then the UI keeps showing the last valid projection and displays the validation errors.
    - **AC-045**: Given product events changed outside the product-tools commands, such as by a git checkout or pull, when the user requests a refresh in the review UI, then the server re-projects from the event store and the UI shows the result.
