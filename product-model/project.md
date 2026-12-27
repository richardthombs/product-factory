<!-- Generated from /product-events. -->
<!-- Do not edit directly. -->
<!-- To change this file, add or modify product events. -->
# Product Factory

Event-sourced product knowledge system for agent-driven software delivery.

# Summary

- Product ID: PROD-001
- Capabilities: 9
- Features: 59
- Requirements: 170
- Acceptance Criteria: 522
- Tests: 548
- Projected from events: 2213
- Last event: EVT-20261227-0024 @ 2026-12-27T08:51:48.593Z

# Capabilities

## CAP-001 — Manage product model structure (delivered)

Enables users to define and extend the core structure of the product model.
Status reason: All 10 of its features are implemented.


### FEAT-001 — Create initial product (implemented)

Creates the first product record in an empty event store.
Status reason: Built and covered by passing test scenarios; recorded as implemented now that test status is shown separately.


Requirements:

- **REQ-001**: The system shall create an initial product record when the event store is empty.
  - Acceptance criteria:
    - **AC-001**: Given an empty event store, when the create-product command is run, then a ProductCreated event is written and the product model is rebuilt. `TEST-001`.

### FEAT-002 — Create capability (implemented)

Adds a new capability to an existing product model.
Status reason: Built and covered by passing test scenarios; recorded as implemented now that test status is shown separately.


Requirements:

- **REQ-002**: The system shall create a capability under an existing product model.
  - Acceptance criteria:
    - **AC-002**: Given an existing product model, when the create-capability command is run, then a CapabilityAdded event is written and the product model is rebuilt. `TEST-002`.

### FEAT-003 — Create feature (implemented)

Adds a feature under an existing capability.
Status reason: create-feature adds a feature with no requirements, writing one FeatureAdded event (AC-314).


Requirements:

- **REQ-003**: The system shall create a feature under an existing capability, with no requirements; requirements are added afterwards with create-requirement.
  - Acceptance criteria:
    - **AC-003** *(deprecated: create-feature and create-requirement no longer create child entities.)*: Given an existing capability, when the create-feature command is run with one acceptance criterion, then the system writes FeatureAdded, RequirementAdded, and AcceptanceCriterionAdded events and rebuilds the model. `TEST-003`.
    - **AC-004** *(deprecated: create-feature and create-requirement no longer create child entities.)*: Given an existing capability, when the create-feature command is run with multiple acceptance criterion texts, then the system creates one acceptance criterion event for each text. `TEST-004`.
    - **AC-314**: Given an existing capability, when create-feature is run with a name and a description, then the system writes one FeatureAdded event, and the rebuilt model shows the feature under the capability with no requirements. `TEST-350`.

### FEAT-008 — Create requirement (implemented)

Adds a requirement to an existing feature.
Status reason: create-requirement adds a requirement with no acceptance criteria, writing one RequirementAdded event (AC-315).


Requirements:

- **REQ-008**: The system shall create a requirement under an existing feature, with no acceptance criteria; acceptance criteria are added afterwards with create-acceptance-criterion.
  - Acceptance criteria:
    - **AC-010** *(deprecated: create-feature and create-requirement no longer create child entities.)*: Given an existing feature, when the create-requirement helper is run, then the system writes a RequirementAdded event and one AcceptanceCriterionAdded event per acceptance criterion and rebuilds the model. `TEST-010`.
    - **AC-011** *(deprecated: create-feature and create-requirement no longer create child entities.)*: Given an existing feature, when the create-requirement helper is run with multiple acceptance criteria, then the new requirement is projected under the feature with all created acceptance criteria. `TEST-011`.
    - **AC-315**: Given an existing feature, when create-requirement is run with a description, then the system writes one RequirementAdded event, and the rebuilt model shows the requirement under the feature with no acceptance criteria. `TEST-351`.

### FEAT-009 — Change existing requirements and acceptance criteria (implemented)

Updates existing requirement and acceptance criterion definitions incrementally as the product evolves.
Status reason: create-acceptance-criterion adds one acceptance criterion to an existing requirement, recording the requirement's revision for reconciliation.


Requirements:

- **REQ-009**: The system shall provide helpers to change existing requirements and acceptance criteria without rewriting accepted history.
  - Acceptance criteria:
    - **AC-012**: Given an existing requirement, when the change-requirement helper is run with a new description, then the system records a RequirementChanged event and projects the updated requirement description. `TEST-013`.
    - **AC-013**: Given an existing acceptance criterion, when the change-acceptance-criterion helper is run with new text, then the system records an AcceptanceCriterionChanged event and projects the updated acceptance criterion text. `TEST-014`.

- **REQ-102**: The system shall provide create-acceptance-criterion, which adds one acceptance criterion to an existing requirement.
  - Acceptance criteria:
    - **AC-274**: Given an existing requirement, when create-acceptance-criterion is run with its ID and the criterion's text, then one AcceptanceCriterionAdded event is written with the next acceptance criterion ID, and the product model is rebuilt. `TEST-310`.
    - **AC-275**: Given a requirement ID that does not exist, when create-acceptance-criterion is run with it, then it stops with an error naming the requirement and writes nothing. `TEST-311`.
    - **AC-276**: Given a requirement that has changed on the base branch since an acceptance criterion was added to it on another branch, when reconcile-events is run, then it reports the addition as a conflict. `TEST-312`.

### FEAT-010 — Reshape feature structure (implemented)

Moves and deprecates existing features while preserving append-only product history.
Status reason: move-acceptance-criterion and move-test move an acceptance criterion or a test scenario to another parent, keeping every id (REQ-113).


Requirements:

- **REQ-010**: The system shall support moving an existing feature to another capability and deprecating an existing feature without deleting its history.
  - Acceptance criteria:
    - **AC-014**: Given an existing feature and a target capability, when the move-feature helper is run, then the system records a FeatureMovedToCapability event and projects the feature under the target capability. `TEST-015`.
    - **AC-015**: Given an existing feature, when the deprecate-feature helper is run with a reason, then the system records a FeatureDeprecated event and projects the feature as deprecated with its deprecation reason. `TEST-016`.

- **REQ-091**: The system shall provide move-requirement, which moves an existing requirement, together with its acceptance criteria and their test scenarios, to another existing feature by writing a RequirementMovedToFeature event, keeping every id unchanged.
  - Acceptance criteria:
    - **AC-230**: Given an existing requirement and a different existing feature, when move-requirement is run, then one RequirementMovedToFeature event is written and the projected model shows the requirement, with its acceptance criteria and test scenarios, under the target feature and no longer under the original feature. `TEST-259`.
    - **AC-231**: Given a requirement or feature that does not exist, or the feature the requirement is already in, when move-requirement runs, then it fails, names the problem and writes no event. `TEST-260`.
    - **AC-232**: Given an event stream with a RequirementMovedToFeature event naming a missing requirement or feature, or the feature the requirement is already in, when the events are validated, then validation fails naming that event. `TEST-261`.
    - **AC-233**: Given a branch that moves a requirement, when branch-delta reports it and the review UI shows the changelog, then the change is described as the requirement moving from one feature to the other. `TEST-262`.
    - **AC-234**: Given a branch that moves a requirement while the base branch has since changed that requirement or either feature, when reconcile-events runs, then it reports a conflict. `TEST-263`.
    - **AC-235**: Given test results for the scenarios of a moved requirement, when results are derived, then they count towards the target feature and no longer towards the original feature. `TEST-264`.

- **REQ-113**: The system shall provide move-acceptance-criterion, which moves an existing acceptance criterion, together with its test scenarios, to another existing requirement, and move-test, which moves an existing test scenario to another existing acceptance criterion, each writing one event and keeping every id unchanged.
  - Acceptance criteria:
    - **AC-316**: Given an existing acceptance criterion and a different existing requirement, or an existing test scenario and a different existing acceptance criterion, when move-acceptance-criterion or move-test is run, then one AcceptanceCriterionMovedToRequirement or TestMovedToAcceptanceCriterion event is written and the projected model shows the moved entity, with any test scenarios beneath it, under the target and no longer under the original parent. `TEST-352`.
    - **AC-317**: Given an acceptance criterion, test scenario, requirement or target acceptance criterion that does not exist, or the parent the entity is already in, when move-acceptance-criterion or move-test runs, then it fails, names the problem and writes no event. `TEST-353`.
    - **AC-318**: Given an event stream with an AcceptanceCriterionMovedToRequirement or TestMovedToAcceptanceCriterion event naming a missing entity or target, or the parent the entity is already in, when the events are validated, then validation fails naming that event. `TEST-354`.
    - **AC-319**: Given a branch that moves an acceptance criterion or a test scenario, when branch-delta reports it and the review UI shows the changelog, then the change is described as the entity moving from one parent to the other. `TEST-355`.
    - **AC-320**: Given a branch that moves an acceptance criterion or a test scenario while the base branch has since changed that entity or its original or target parent, when reconcile-events runs, then it reports a conflict. `TEST-356`.
    - **AC-321**: Given test results for a moved test scenario, or for the test scenarios of a moved acceptance criterion, when results are derived, then they count towards the target and the nodes above it, and no longer towards the original parent. `TEST-357`.

### FEAT-011 — Track capability and feature readiness (implemented)

Represents capability and feature status transitions for planning and delivery workflow.
Status reason: Verified is derived from test results instead of being recorded.


Requirements:

- **REQ-011**: The system shall record capability and feature status changes and project the resulting readiness metadata.
  - Acceptance criteria:
    - **AC-016**: Given an existing feature, when the set-feature-status helper is run with a new status, then the system records a FeatureStatusChanged event and projects the updated feature readiness state. `TEST-017`.
    - **AC-017**: Given an existing capability, when the set-capability-status helper is run with a new status, then the system records a CapabilityStatusChanged event and projects the updated capability readiness state. `TEST-018`.

- **REQ-052**: The system shall record feature statuses only up to implemented; verified is not a recorded status but is derived from test results.
  - Acceptance criteria:
    - **AC-129**: Given a feature, when set-feature-status is run with status verified, then the command fails with an explanation and no event is written. `TEST-122`.
    - **AC-130**: Given a FeatureStatusChanged event with status verified, when validate-events is run, then an invalid status error is reported. `TEST-123`.

### FEAT-014 — Change feature names and descriptions (implemented)

Updates existing feature descriptions incrementally as the product evolves.
Status reason: change-feature now also changes a feature's name, and refuses when nothing would change.


Requirements:

- **REQ-016**: The system shall provide a helper to change an existing feature description without rewriting accepted history.
  - Acceptance criteria:
    - **AC-026**: Given an existing feature, when the change-feature helper is run with a new description, then the system records a FeatureChanged event and projects the updated feature description. `TEST-029`.

- **REQ-105**: change-feature shall also change a feature's name, with --name, alone or together with --description.
  - Acceptance criteria:
    - **AC-285**: Given a feature, when change-feature is run with --name, then one FeatureChanged event records the new name, and the product model, the review UI and branch-delta show it. `TEST-321`.
    - **AC-286**: Given change-feature is run without any value that differs from the current one, when it runs, then it stops, explaining that nothing would change, and writes nothing. `TEST-322`.

### FEAT-040 — Change the product and capabilities (implemented)

Lets the product's and each capability's name and description be changed after they are recorded, keeping their IDs and history.
Status reason: change-product and change-capability change names and descriptions, refuse when nothing would change, and branch-delta lists the new values.


Requirements:

- **REQ-103**: The system shall provide change-product, which changes the product's name, its description, or both.
  - Acceptance criteria:
    - **AC-278**: Given the product, when change-product is run with --name, --description or both, then one ProductChanged event records only the values given, and the product model and the review UI show them. `TEST-314`.
    - **AC-279**: Given change-product is run without any value that differs from the current one, when it runs, then it stops, explaining that nothing would change, and writes nothing. `TEST-315`.
    - **AC-280**: Given a branch that changes the product's name or description, when branch-delta is run, then the report lists the change with its new values. `TEST-316`.

- **REQ-104**: The system shall provide change-capability, which changes a capability's name, its description, or both.
  - Acceptance criteria:
    - **AC-281**: Given a capability, when change-capability is run with --name, --description or both, then one CapabilityChanged event records only the values given, and the product model and the review UI show them. `TEST-317`.
    - **AC-282**: Given change-capability is run without any value that differs from the current one, when it runs, then it stops, explaining that nothing would change, and writes nothing. `TEST-318`.
    - **AC-283**: Given a branch that changes a capability's name or description, when branch-delta is run, then the report lists the change with its new values. `TEST-319`.
    - **AC-284**: Given a capability ID that does not exist, when change-capability is run with it, then it stops with an error naming the capability and writes nothing. `TEST-320`.

### FEAT-041 — Deprecate requirements, acceptance criteria and test scenarios (implemented)

Retires requirements, acceptance criteria and test scenarios that no longer apply, keeping them and their history but no longer counting them towards coverage or test status.
Status reason: deprecate-requirement, deprecate-acceptance-criterion and deprecate-test retire entities with a reason; deprecated entities no longer count, refuse changes, and are shown in the review UI, branch-delta and test-results.


Requirements:

- **REQ-106**: The system shall provide deprecate-requirement, deprecate-acceptance-criterion and deprecate-test, each of which marks an existing entity as deprecated with a reason, keeping it and its history.
  - Acceptance criteria:
    - **AC-287**: Given a requirement, when deprecate-requirement is run with its ID and a reason, then one RequirementDeprecated event is written, and the product model shows the requirement as deprecated with the reason. `TEST-323`.
    - **AC-288**: Given an acceptance criterion, when deprecate-acceptance-criterion is run with its ID and a reason, then one AcceptanceCriterionDeprecated event is written, and the product model shows the acceptance criterion as deprecated with the reason. `TEST-324`.
    - **AC-289**: Given a test scenario, when deprecate-test is run with its ID and a reason, then one TestDeprecated event is written, and the product model shows the test scenario as deprecated with the reason. `TEST-325`.
    - **AC-290**: Given an entity that does not exist or is already deprecated, when it is deprecated, then the command stops with an error and writes nothing. `TEST-326`.

- **REQ-107**: Deprecated requirements, acceptance criteria and test scenarios, and everything beneath them, shall not count towards coverage or test status.
  - Acceptance criteria:
    - **AC-291**: Given a deprecated acceptance criterion without tests, when coverage is worked out, then no node above it is Partial coverage because of it. `TEST-327`.
    - **AC-292**: Given a deprecated test scenario that failed or never ran, when test status is worked out, then no node above it counts it. `TEST-328`.
    - **AC-293**: Given a deprecated requirement, when coverage and test status are worked out, then none of its acceptance criteria or test scenarios count. `TEST-329`.
    - **AC-294**: Given results for a deprecated test scenario, when test-results runs, then it lists them as results for a deprecated scenario, so the test's code can be removed. `TEST-330`.

- **REQ-108**: The system shall refuse to add beneath, change or move a deprecated requirement, acceptance criterion or test scenario.
  - Acceptance criteria:
    - **AC-295**: Given a deprecated requirement, acceptance criterion or test scenario, when a command would add beneath it, change it or move it, then the command stops, saying it is deprecated, and writes nothing. `TEST-331`, `TEST-358`.

- **REQ-109**: The review UI and branch-delta shall show these deprecations.
  - Acceptance criteria:
    - **AC-296**: Given a deprecated requirement, acceptance criterion or test scenario, when the review UI shows it, then it is still shown, marked Deprecated with its reason. `TEST-332`.
    - **AC-297**: Given a branch that deprecates any of them, when branch-delta is run, then the report lists each deprecation with its reason. `TEST-333`.

- **REQ-110**: Deprecated features and capabilities, and everything beneath them, shall not count towards coverage or test status either.
  - Acceptance criteria:
    - **AC-298**: Given a deprecated feature whose tests failed or never ran, when test status is worked out, then the capability and product above it do not count them. `TEST-334`.
    - **AC-299**: Given a deprecated capability, when coverage and test status are worked out, then the product does not count anything beneath it. `TEST-335`.

## CAP-002 — Validate and project product model (delivered)

Enables users to validate product events and regenerate the current-state product model.
Status reason: All 8 of its features are implemented.


### FEAT-004 — Validate product events (implemented)

Validates the product event stream against schemas and repository rules.
Status reason: Built and covered by passing test scenarios; recorded as implemented now that test status is shown separately.


Requirements:

- **REQ-004**: The system shall validate product event files against schemas and repository-level consistency rules.
  - Acceptance criteria:
    - **AC-005**: Given a set of product event files, when validate-events is run, then the system reports schema or reference errors and succeeds only when the event stream is valid. `TEST-005`.

- **REQ-019**: The system shall validate optional concurrency metadata for product events, including entity-specific revision and last-entity-event preconditions.
  - Acceptance criteria:
    - **AC-032**: Given concurrency preconditions that reference existing entities and prior events affecting those same entities, when validate-events is run, then the event stream is accepted as valid structured concurrency metadata. `TEST-036`.
    - **AC-033**: Given concurrency preconditions that reference missing entities or last-event ids that did not affect the referenced entity, when validate-events is run, then it reports validation errors. `TEST-037`.

### FEAT-005 — Project current-state product model (implemented)

Projects accepted product events into generated YAML that represents the current product state.
Status reason: Built and covered by passing test scenarios; recorded as implemented now that test status is shown separately.


Requirements:

- **REQ-005**: The system shall deterministically project accepted product events into generated YAML documentation of current state.
  - Acceptance criteria:
    - **AC-006**: Given a valid event stream, when project-model is run, then the system generates deterministic YAML files for the product, capabilities, features, requirements, acceptance criteria, and indexes. `TEST-006`, `TEST-008`.

- **REQ-020**: The system shall derive deterministic entity revisions and last affecting event ids during replay and projection for accepted entities.
  - Acceptance criteria:
    - **AC-034**: Given accepted events affecting capabilities, features, requirements, acceptance criteria, or tests, when project-model is run, then the projected model includes deterministic derived revision metadata for those entities. `TEST-030`.

### FEAT-006 — Rebuild product model (implemented)

Validates events and regenerates the product model in one command.
Status reason: Built and covered by passing test scenarios; recorded as implemented now that test status is shown separately.


Requirements:

- **REQ-006**: The system shall provide a rebuild command that validates events and regenerates the product model.
  - Acceptance criteria:
    - **AC-007**: Given a valid event stream, when rebuild is run, then the system validates events and regenerates the product model successfully. `TEST-012`.

### FEAT-007 — Create tests for acceptance criteria (implemented)

Defines test scenarios for acceptance criteria. Each scenario has a TEST id and a description of what it checks; the test code refers to the TEST id, and the product model never reads or changes source code.
Status reason: Tests are scenarios with descriptions; create-test and change-test never touch source code, and validation no longer checks test source.


Requirements:

- **REQ-007**: The system shall provide a create-test command that records a test scenario for one acceptance criterion, with a new TEST id and a scenario description, without reading or changing any source file.
  - Acceptance criteria:
    - **AC-008**: Given an acceptance criterion id and a scenario description, when create-test is run, then one TestCreated event is recorded with a new TEST id, the acceptance criterion id and the description, and no source file is read or changed. `TEST-009`.
    - **AC-009**: Given recorded test scenarios, when project-model is run, then the generated model lists each TEST id under its acceptance criterion and projects each test with its scenario description, or with its recorded file path and test name if it was created before scenario descriptions existed. `TEST-007`, `TEST-071`.

- **REQ-035**: The system shall let the description of an existing test scenario be changed while keeping its TEST id.
  - Acceptance criteria:
    - **AC-069**: Given an existing TEST id and a new scenario description, when change-test is run, then a TestChanged event is recorded and the projected test shows the new description with its revision increased by one. `TEST-072`.
    - **AC-070**: Given a TEST id that does not exist, when change-test is run, then the command fails and no event is written. `TEST-073`.

- **REQ-036**: The system shall no longer check test source code when validating product events, while keeping earlier TestCreated events that record a file path and test name valid.
  - Acceptance criteria:
    - **AC-071**: Given a TestCreated event whose recorded file or test name has since been renamed or removed, when validate-events is run, then no error is reported for it. `TEST-074`.
    - **AC-072**: Given a TestCreated event recorded before scenario descriptions existed, with a file path and test name but no description, when validate-events is run, then it is accepted. `TEST-075`.

- **REQ-087**: A test scenario shall optionally list the platforms it does not apply to, set when it is created and changed with change-test. A scenario that excludes no platform applies to every platform.
  - Acceptance criteria:
    - **AC-219**: Given create-test run with --exclude-platform windows, when the scenario is created, then its TestCreated event and the projected test record that it is excluded from windows. `TEST-248`.
    - **AC-220**: Given an existing scenario, when change-test is run with --exclude-platform, then its excluded platforms are replaced; when run with --no-excluded-platforms, then it applies to every platform again; and its description is unchanged unless one is also given. `TEST-249`.
    - **AC-221**: Given an excluded platform that is not a valid platform name, when create-test or change-test runs, then it fails, names the problem and writes no event. `TEST-250`.

### FEAT-019 — Order product events deterministically (implemented)

Gives every product event a timestamp and a position in replay order that do not depend on clock skew, command timing or time zones.
Status reason: Commands share one non-regressing UTC timestamp per command; replay orders by instant then numeric sequence; non-UTC timestamps rejected.


Requirements:

- **REQ-031**: The system shall timestamp events written by product-tools commands so that they are never ordered before existing history.
  - Acceptance criteria:
    - **AC-060**: Given a command that writes several events, when it runs without an explicit occurred-at value, then all of its events share one UTC timestamp and replay in the order of their sequence numbers. `TEST-062` *(deprecated: No command writes more than one event since create-feature and create-requirement stopped creating child entities.)*.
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

## CAP-003 — Review product model (delivered)

Enables users to browse and review the current product model in a web-based UI that stays up to date as product events are appended.
Status reason: Browsing, test results, event notifications and live updates of the review UI are implemented and tested.


### FEAT-016 — Browse product model in a web UI (implemented)

Serves a React web UI that presents the product model projected from the current branch's product events.
Status reason: AC-460 built: the details panel scrolls back to the top when another entity is selected (DEL-028 done at fb5115c).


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
    - **AC-460**: Given the details panel has been scrolled down, when another entity is selected, then the panel is scrolled back to the top so the start of the selected entity is visible. `TEST-486`.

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

### FEAT-017 — Publish event notifications (implemented)

Publishes a notification over a local, per-repository IPC channel (a named pipe on Windows, a Unix domain socket on macOS and Linux) whenever product events are appended, so subscribed processes can react without watching the file system.
Status reason: Notification hub, channel derivation and publishing from every command are implemented and tested.


Requirements:

- **REQ-023**: The system shall publish a notification identifying the appended event ids over the repository's local IPC channel whenever a product-tools command appends events to the event store.
  - Acceptance criteria:
    - **AC-040**: Given a subscriber connected to the notification hub, when a command appends one or more events, then after the events have been written the subscriber receives one notification as a single line of JSON containing a schema version, the repository root and the appended event ids. `TEST-201`.
    - **AC-041**: Given no notification hub is listening on the repository's channel, when a command appends events, then the command succeeds without reporting an error and waits no more than 200 milliseconds for the channel. `TEST-202`, `TEST-203`.
    - **AC-042**: Given a command that fails and removes the events it wrote, when it finishes, then no event notification is published. `TEST-204`.

- **REQ-025**: The system shall derive the IPC channel address from the repository root, using a named pipe on Windows and a Unix domain socket on macOS and Linux, so that each clone and worktree has its own channel.
  - Acceptance criteria:
    - **AC-046**: Given the tools run on Windows, macOS or Linux, when the channel address is derived for a repository root, then it is a named pipe on Windows and a Unix domain socket path of at most 100 characters on macOS and Linux, and the same root always yields the same address. `TEST-205`.
    - **AC-047**: Given two clones or worktrees of the repository, when events are appended in one of them, then subscribers on the other's channel receive no notification. `TEST-206`.
    - **AC-048**: Given a Unix domain socket file left behind by a hub that has exited, when a new hub starts for the same repository, then it removes the stale file and listens successfully. `TEST-207`.

- **REQ-026**: The system shall provide a notification hub that accepts publisher and subscriber connections on the repository's channel and forwards each published notification to every connected subscriber.
  - Acceptance criteria:
    - **AC-049**: Given two subscribers connected to the notification hub, when a publisher sends a notification, then both subscribers receive it. `TEST-208`.
    - **AC-050**: Given a notification hub already listening on a repository's channel, when a second hub attempts to start for the same repository, then it reports that the channel is in use and the running hub is unaffected. `TEST-209`.

### FEAT-018 — Live-update the review UI (implemented)

Updates the review UI when product events are appended, without a page reload.
Status reason: Rebuilding the projection reuses unchanged files and Git history and asks Git a fixed number of questions, keeping live updates within two seconds on a 2,000-event repository.


Requirements:

- **REQ-024**: The system shall re-project the product model and push the updated projection to connected review UI clients when an event notification is received.
  - Acceptance criteria:
    - **AC-043**: Given the review UI is open, when a command appends an event, then the UI shows the updated projection within two seconds without a page reload. `TEST-210`, `TEST-211`, `TEST-212`.
    - **AC-044**: Given the review UI is open, when appended events make the event stream invalid, then the UI keeps showing the last valid projection and displays the validation errors. `TEST-213`, `TEST-214`.
    - **AC-045**: Given product events changed outside the product-tools commands, such as by a git checkout or pull, when the user requests a refresh in the review UI, then the server re-projects from the event store and the UI shows the result. `TEST-215`, `TEST-216`.

- **REQ-077**: The product test reporter shall publish a notification over the repository's channel when a test run finishes, and the review UI shall then show the run's results without a page reload.
  - Acceptance criteria:
    - **AC-190**: Given the review UI is open, when a test run using the product test reporter finishes, then the UI shows the run's results within two seconds without a page reload. `TEST-217`.
    - **AC-191**: Given no notification hub is listening on the repository's channel, when a test run using the product test reporter finishes, then the run is unaffected and the reporter waits no more than 200 milliseconds for the channel. `TEST-218`.

- **REQ-101**: The review server shall keep the two-second live-update promise on a realistically sized repository: rebuilding the projection after a command shall not depend on how many events have not changed, or on how many commits produced test results.
  - Acceptance criteria:
    - **AC-272**: Given a repository with 2,000 product events and test results from runs on 25 commits, when a command appends an event, then the review UI shows the updated projection within two seconds. `TEST-308`.
    - **AC-273**: Given test results from runs on 1 commit or on 25 commits, when the projection is rebuilt, then the same number of Git commands is run. `TEST-309`.

### FEAT-027 — Show test results in the review UI (implemented)

Shows each test scenario with its last result, and acceptance criterion, requirement and feature roll-ups, in the review UI.
Status reason: No tests and Partial coverage are distinguished.


Requirements:

- **REQ-048**: The review UI shall show each test scenario with its last result and how long ago it was produced.
  - Acceptance criteria:
    - **AC-110**: Given a test scenario, when it is shown in the review UI, then its description is shown, or its recorded file path and test name if it has no description. `TEST-106`.
    - **AC-111**: Given a test with a result, when it is shown in the review UI, then its status and age in time are shown, such as passed 3 days ago. `TEST-107`, `TEST-108`.
    - **AC-112**: Given a result whose commit is reachable from the checked-out commit, when it is shown in the review UI, then its age in commits is also shown, such as passed 3 commits ago. `TEST-109`, `TEST-110`.
    - **AC-113**: Given a result whose commit is not reachable from the checked-out commit, for example from another branch, a squash merge or a shallow clone, when it is shown in the review UI, then its branch or short commit is shown instead of a commit count. `TEST-111`.
    - **AC-114**: Given a result from another branch or from a working tree with uncommitted changes, when it is shown in the review UI, then it is labelled as such. `TEST-112`.
    - **AC-115**: Given a test that last failed and has passed before, when it is shown in the review UI, then it shows failing since its first failure and when it last passed. `TEST-113`.
    - **AC-116**: Given a stale, flaky, skipped, incomplete or running result, when it is shown in the review UI, then it is labelled with that state and a tooltip explaining it. `TEST-114`.

- **REQ-049**: The review UI shall never show a missing result as a pass or a failure.
  - Acceptance criteria:
    - **AC-117**: Given a test with no result on a platform, when it is shown in the review UI, then its icon for that platform is red and its tooltip says it has never run there, never that it passed or failed. `TEST-115`.
    - **AC-118**: Given a node with no tests beneath it, when it is shown in the review UI, then its test status shows No tests, distinct from Never run. `TEST-116`.
    - **AC-119**: Given a missing or empty test-events folder, when the review UI is opened, then it shows that no test runs have been received yet, with instructions for setting up test reporting. `TEST-117`.
    - **AC-120**: Given a requirement, feature, capability or the product, when it is shown in the review UI, then no count or percentage of tests is shown on the page, and each of its platform icons has a tooltip giving how many of the tests beneath it passed on that platform. `TEST-118`.
    - **AC-121**: Given orphan results, when the review UI is opened, then they are listed separately with their TEST ids. `TEST-119`.

- **REQ-054**: The review UI shall show an implemented feature as Implemented followed by its test status, with no combined status badge.
  - Acceptance criteria:
    - **AC-135**: Given an implemented feature whose tests all passed on every platform, when it is shown in the review UI, then it shows an Implemented pill followed by a green icon for each platform, and no Verified badge appears. `TEST-128`.
    - **AC-136**: Given an implemented feature whose tests have not all passed on a platform, when it is shown in the review UI, then it shows an Implemented pill followed by that platform's icon in yellow or red. `TEST-129`.
    - **AC-137**: Given an implemented feature, when it is shown in the review UI, then Implemented is followed by one icon for each platform, and nothing combines its recorded status with its test results, or its platforms with each other. `TEST-130`.

- **REQ-056**: The review UI shall show every node's test status after its recorded status, when it has one, as one icon for each platform and no numbers: green when every test beneath it passed on that platform, yellow when some did and red when none did. No tests and Partial coverage are shown as pills.
  - Acceptance criteria:
    - **AC-139**: Given a feature or capability, when it is shown in the review UI, then its recorded status pill is followed by its platform icons, each with a tooltip explaining it. `TEST-132`.
    - **AC-140**: Given a test, acceptance criterion or requirement, when it is shown in the review UI, then its platform icons are shown on their own, without a recorded status pill. `TEST-133`.
    - **AC-141**: Given the product, when the review UI is opened, then the header shows the product's test status. `TEST-134`.
    - **AC-142**: Given a node shown in the review UI, when the user hovers over or focuses on one of its platform icons, then a tooltip, also read by screen readers, gives the platform and how many of the tests beneath it passed there, for example Linux: 3 of 4 tests passed. `TEST-135`.

- **REQ-058**: The review UI shall show No tests in red and Partial coverage in the warning colour.
  - Acceptance criteria:
    - **AC-145**: Given a node with no tests beneath it, when it is shown in the review UI, then its test status reads No tests in red. `TEST-139`.
    - **AC-146**: Given a node with Partial coverage, when it is shown in the review UI, then its test status reads Partial coverage in the warning colour, with a tooltip explaining that some acceptance criteria beneath it have no tests. `TEST-140`.

- **REQ-089**: The review UI shall show a platform that a test, or every test beneath a node, does not apply to as not applicable, with a grey platform icon, and shall show in a test's details the platforms it is excluded from.
  - Acceptance criteria:
    - **AC-225**: Given a test excluded from windows, when it is shown in the review UI, then its Windows icon is grey with a tooltip saying it does not apply to Windows, and its details list Windows as excluded and show its Windows result as not applicable, not as skipped or never run. `TEST-254`.
    - **AC-226**: Given a node with tests excluded from a platform, when the tooltip of that platform's icon is shown, then it says how many of its tests do not apply there, for example Windows: 8 of 8 tests passed. 1 not applicable. `TEST-255`.

## CAP-004 — Verify product behaviour with test results (partially_delivered)

Enables users to see, for each test scenario, acceptance criterion, requirement and feature, whether its tests have run and are passing, using results that the test code reports against TEST ids.
Status reason: Scenario tests, the result event format, vitest reporting, the results projection and the review UI are implemented; xUnit, NUnit and Rust reporting are still being defined.


### FEAT-020 — Define the test result event format (implemented)

Defines a versioned, language-neutral format for the events that test runs write, how they are ordered, and where they are stored.
Status reason: The test-events folder is specified and tested as disposable.


Requirements:

- **REQ-037**: The system shall define a versioned, language-neutral JSON Schema for test result events, covering run_started, test_started, test_finished and run_finished.
  - Acceptance criteria:
    - **AC-073**: Given a test result event, when it is validated against the schema, then it must carry a schema version, its event type, a run id, a sequence number within the run, and an occurred_at UTC timestamp ending in Z. `TEST-076`.
    - **AC-074**: Given a run_started event, when it is validated against the schema, then it must record the commit SHA, the branch, whether the working tree had uncommitted changes, and whether the run was local or in CI. `TEST-077`.
    - **AC-075**: Given a test_finished event, when it is validated against the schema, then it must record the TEST id, a status of passed, failed or skipped, and the duration, plus a short failure message when the status is failed. `TEST-078`.

- **REQ-038**: The system shall store the events of each test run as UTF-8 JSON Lines in a git-ignored test-events folder at the checkout root, one file per run named after the run id, and never in product-events or product-model.
  - Acceptance criteria:
    - **AC-076**: Given two test runs at the same time, when they write events, then each run writes only to its own file. `TEST-079`.
    - **AC-077**: Given a test run that stops part-way through, when its file is read, then every line written before it stopped is still a complete, valid event. `TEST-080`.
    - **AC-078**: Given a test process started in a subfolder such as bin/Debug or a crate folder, when it writes events, then it finds the checkout root by walking up to a folder containing .git or product-events, unless the PRODUCT_TEST_EVENTS_DIR environment variable names a different folder. `TEST-081`.
    - **AC-079**: Given a fresh clone, when tests have run and git status is checked, then the test-events folder is ignored by git and nothing has been added to product-events or product-model. `TEST-082`.

- **REQ-039**: The system shall order test result events by occurred_at as a point in time, then by run id, then by sequence number compared as a number.
  - Acceptance criteria:
    - **AC-080**: Given events from several runs, some with the same occurred_at, when they are read, then they are ordered by occurred_at, then run id, then numeric sequence number, whatever the file names or the order the files were read in. `TEST-083`.

- **REQ-050**: The system shall treat the test-events folder as disposable: deleting any or all of its run files loses only the results they held and never causes an error.
  - Acceptance criteria:
    - **AC-122**: Given the test-events folder has been deleted, when results are projected or the review UI is opened, then every test shows as never run without an error, and the next test run creates the folder again. `TEST-120`.
    - **AC-123**: Given some run files have been deleted, when results are projected, then each test's last result and last pass come only from the remaining files. `TEST-121`.

### FEAT-021 — Report vitest results (implemented)

Lets a vitest test be marked with a TEST id and reports its result as test result events, without the test knowing which acceptance criterion it verifies.
Status reason: ProductTestReporter reports results for tests marked [TEST-nnn]; this repository uses it.


Requirements:

- **REQ-040**: The system shall provide a vitest integration that lets a test be marked with one or more TEST ids and writes test result events for each marked test it runs.
  - Acceptance criteria:
    - **AC-081**: Given a vitest test marked with a TEST id, when it runs, then test_started and test_finished events are written for that TEST id, with a status of passed, failed or skipped. `TEST-084`.
    - **AC-082**: Given a marked vitest test that fails an assertion or throws, when it runs, then a test_finished event with status failed and a short failure message is written for its TEST id. `TEST-085`.
    - **AC-083**: Given a vitest test marked with two TEST ids, when it runs, then each TEST id gets its own test_started and test_finished events with the same status and duration. `TEST-086`.
    - **AC-084**: Given a vitest run, when it starts and ends, then run_started and run_finished events are written before and after all of its test events. `TEST-087`.
    - **AC-085**: Given a vitest test with no TEST id marker, when it runs, then no test result events are written for it. `TEST-088`.

### FEAT-022 — Report xUnit results (defining)

Lets a C# xUnit test be marked with a TEST id attribute and reports its result as test result events.
Status reason: Specified from the test results design discussion; not yet reviewed.


Requirements:

- **REQ-041**: The system shall provide an xUnit integration that writes test result events for tests marked with one or more ProductTest attributes.
  - Acceptance criteria:
    - **AC-086**: Given an xUnit test with a [ProductTest("TEST-nnn")] attribute, when it runs, then test_started and test_finished events are written for that TEST id, including a failure message when it fails.
    - **AC-087**: Given an xUnit test with two ProductTest attributes, when it runs, then each TEST id gets its own events with the same status and duration.

### FEAT-023 — Report Rust test results (defining)

Lets a Rust test be marked with a TEST id attribute macro and reports its result as test result events.
Status reason: Specified from the test results design discussion; not yet reviewed.


Requirements:

- **REQ-042**: The system shall provide a Rust attribute macro, product_test, that writes test result events for the test it marks.
  - Acceptance criteria:
    - **AC-088**: Given a Rust test marked #[product_test("TEST-nnn")], when it runs, then test_started and test_finished events are written for that TEST id.
    - **AC-089**: Given a marked Rust test that panics, when it runs, then a test_finished event with status failed and the panic message is written.
    - **AC-090**: Given a Rust test marked with two TEST ids, when it runs, then each TEST id gets its own events with the same status and duration.

### FEAT-024 — Convert JUnit XML results (deprecated)

Converts JUnit XML reports into test result events, for test frameworks without their own integration.
Status reason: Dropped: each framework gets its own integration so results include running and incomplete tests, per-test timing and run context, rather than a lossy conversion of JUnit XML reports.

Deprecated reason: Dropped: each framework gets its own integration so results include running and incomplete tests, per-test timing and run context, rather than a lossy conversion of JUnit XML reports.


Requirements:

- **REQ-043**: The system shall convert a JUnit XML report into a test run file, using a product_test_id property on each test case to identify its TEST id.
  - Acceptance criteria:
    - **AC-091**: Given a JUnit XML report whose test cases carry a product_test_id property, when it is converted, then one run file is written containing run events and a test_started and test_finished event for each of those test cases.
    - **AC-092**: Given a JUnit XML test case without a product_test_id property, when the report is converted, then no events are written for it.

### FEAT-025 — Project test results (implemented)

Builds a view of the latest result for every TEST id from the test-events folder, and rolls the results up to acceptance criteria, requirements and features.
Status reason: Rewording a scenario or its criterion now invalidates its results until it runs again (REQ-148, WP-014).


Requirements:

- **REQ-044**: The system shall project test result events into a results view holding, for each TEST id, its last result and its last pass, without writing to product-events or product-model.
  - Acceptance criteria:
    - **AC-093**: Given events from several runs, when results are projected, then each TEST id has a last result recording status, finish time, commit, branch, uncommitted-changes flag, run id, duration, failure message and local or CI source, and separately its last pass. `TEST-089`.
    - **AC-094**: Given a run that reported only some tests, when results are projected, then only those tests change and every other test keeps its earlier result. `TEST-090`.
    - **AC-095**: Given two results for the same TEST id from different runs, when results are projected, then the one that comes later in test result event order is the last result. `TEST-091`.
    - **AC-096**: Given a skip after an earlier pass or failure on the same platform, when results are projected, then the test's details still show that earlier result, labelled skipped, and on that platform the test counts as not passed. `TEST-092`.
    - **AC-097**: Given several test_finished events for one TEST id in one run, such as parameterised cases, when results are projected, then that run counts as failed if any of them failed, as skipped if all were skipped, and otherwise as passed. `TEST-093`.
    - **AC-098**: Given a test_finished event that the test framework reported as passing only after a retry, when results are projected, then the result is passed and flagged as flaky. `TEST-094`.
    - **AC-099**: Given the same event read twice, identified by its run id and sequence number, when results are projected, then it is counted only once. `TEST-095`.
    - **AC-100**: Given a result for a TEST id that is not in the product model, when results are projected, then it is listed as an orphan result and not discarded. `TEST-096`.
    - **AC-101**: Given a test-events folder, when results are projected, then the results view is built from that folder alone and nothing is written to product-events or product-model. `TEST-097`.

- **REQ-045**: The system shall record a test that started but did not finish as incomplete, and a test in a run that may still be going as running.
  - Acceptance criteria:
    - **AC-102**: Given a run with a run_finished event, when a test has a test_started event but no test_finished event in that run, then its result for that run is incomplete. `TEST-098`.
    - **AC-103**: Given a run without a run_finished event whose file has not changed for 30 minutes, when results are projected, then its unfinished tests are incomplete; if the file changed more recently, they are shown as running. `TEST-099`.

- **REQ-046**: The system shall give every node in the product tree, on each platform, a count of the tests beneath it and of those whose latest outcome on that platform is a pass, and from those a test status for that platform: all passed, some passed or none passed. A node with no tests beneath it has the status No tests instead.
  - Acceptance criteria:
    - **AC-104**: Given a node with tests beneath it, when results are rolled up for a platform, then it counts every test beneath it and those whose latest outcome on that platform is a pass, and its status on that platform is all passed when every test passed, some passed when at least one but not all did, and none passed when none did. `TEST-100`.
    - **AC-105**: Given a node with no tests anywhere beneath it, when results are rolled up, then its test status is No tests, even when it has children. `TEST-101`, `TEST-137`.
    - **AC-106**: Given a test whose last result came from a commit before its acceptance criterion last changed, when results are projected, then the result is labelled Stale in the test's details and still counts in the roll-up by its outcome. `TEST-102`, `TEST-103`.
    - **AC-107**: Given a test whose latest outcome on a platform is a failure, an incomplete run, a skip or no run at all, when results are rolled up, then it counts as not passed on that platform, and no Stale, Flaky, Skipped or Running label is carried up to the nodes above it. `TEST-104`.
    - **AC-108**: Given a requirement, feature, capability or the product, when results are rolled up, then for each platform it records how many tests are beneath it and how many of them passed there, and never a percentage. `TEST-105`.

- **REQ-053**: The system shall report, in npm run test-results, for each platform, how many features recorded as implemented have all, some or none of their tests passed.
  - Acceptance criteria:
    - **AC-131**: Given implemented features with different test statuses, when npm run test-results is run, then it reports how many implemented features have each test status. `TEST-124`.
    - **AC-132**: Given a feature whose recorded status is not implemented, such as evolving, when npm run test-results is run, then it is not counted among the implemented features, whatever its test status. `TEST-125`.
    - **AC-133**: Given an implemented feature whose tests have not all passed on a platform, when npm run test-results is run, then the report names that feature under that platform. `TEST-126`.
    - **AC-134**: Given an implemented feature whose test status is not Passed, when npm run test-results is run, then it is listed by id with its test status. `TEST-127`.

- **REQ-055**: The system shall leave deprecated features and deprecated capabilities out of the test status of the nodes above them.
  - Acceptance criteria:
    - **AC-138**: Given a capability with a deprecated feature whose tests are failing, when results are rolled up, then neither the capability's nor the product's test status is affected by that feature. `TEST-131`.

- **REQ-057**: The system shall distinguish a node with no tests beneath it (No tests) from one with some tests but at least one acceptance criterion without any (Partial coverage).
  - Acceptance criteria:
    - **AC-143**: Given a requirement, feature, capability or the product with at least one test beneath it and at least one acceptance criterion without tests, when results are rolled up, then it is marked Partial coverage, whatever its results on each platform. `TEST-136`.
    - **AC-144**: Given an acceptance criterion, when results are rolled up, then its test status is never Partial coverage, because it either has tests or has none. `TEST-138`.

- **REQ-148**: The system shall invalidate a test scenario's results when the acceptance criterion it belongs to, or the scenario itself, is reworded, until the scenario next has a result.
  - Acceptance criteria:
    - **AC-445**: Given an acceptance criterion with test scenarios, when change-acceptance-criterion rewords it, then one results_invalidated test result event, naming each of its scenarios that is not deprecated and the product event that changed the criterion, is written to the test-events folder, and nothing is added to the product events or the product model. `TEST-451`.
    - **AC-446**: Given a test scenario, when change-test rewords it, then one results_invalidated test result event naming that scenario and the product event is written to the test-events folder. `TEST-452`.
    - **AC-447**: Given an invalidated scenario, when results are worked out, then its latest outcome on every platform, including platforms whose results were imported from CI, is Needs re-run, which counts as not passed and is shown as Needs re-run, not as failed. `TEST-453`.
    - **AC-448**: Given an invalidated scenario, when a later run records a result for it on a platform, then that result becomes its latest outcome on that platform, and other platforms stay at Needs re-run until they run it. `TEST-454`.

### FEAT-026 — Compact old test runs (deprecated)

Reduces the number of stored test run files without changing the projected results.
Status reason: test-events/ is ephemeral and git-ignored; clearing it is the intended way to reclaim space, so compaction is not needed.

Deprecated reason: test-events/ is ephemeral and git-ignored; clearing it is the intended way to reclaim space, so compaction is not needed.


Requirements:

- **REQ-047**: The system shall compact old test run files without changing the projected results.
  - Acceptance criteria:
    - **AC-109**: Given test run files older than a chosen age, when compaction is run, then they are replaced by a compacted file and the projected results are identical before and after.

### FEAT-028 — Report NUnit results (defining)

Lets a C# NUnit test be marked with a TEST id attribute and reports its result as test result events.
Status reason: Specified alongside the xUnit integration; not yet reviewed.


Requirements:

- **REQ-051**: The system shall provide an NUnit integration that writes test result events for tests marked with one or more ProductTest attributes.
  - Acceptance criteria:
    - **AC-124**: Given an NUnit test with a [ProductTest("TEST-nnn")] attribute, when it runs, then test_started and test_finished events are written for that TEST id, including a failure message when it fails.
    - **AC-125**: Given an NUnit test with two ProductTest attributes, when it runs, then each TEST id gets its own events with the same status and duration.
    - **AC-126**: Given an NUnit test with several [TestCase] parameter sets and one ProductTest attribute, when it runs, then each case writes its own test_finished event for that TEST id.
    - **AC-127**: Given an NUnit test with a [Retry] attribute that passes only after failing, when it runs, then its test_finished event has status passed and is flagged flaky.
    - **AC-128**: Given an NUnit test with an [Ignore] attribute and a ProductTest attribute, when the tests run, then a test_finished event with status skipped is written for its TEST id.

### FEAT-035 — Record the platform of test runs (implemented)

Records which operating system, processor architecture and runtime each test run used, and gives every node a separate test result for each platform declared in the configuration, never combining platforms into one result.
Status reason: Implemented and passing on Linux, Windows and macOS in CI.


Requirements:

- **REQ-079**: Each test run shall record the operating system, processor architecture and runtime version it ran on, naming the operating systems linux, windows and macos.
  - Acceptance criteria:
    - **AC-194**: Given a test run on Linux, Windows or macOS, when its run_started event is written, then it records the operating system as linux, windows or macos, the processor architecture, and the runtime name and version. `TEST-222`.
    - **AC-195**: Given test result files written before platforms were recorded, when they are read, then they are valid, and their results count on every declared platform, or, when none are declared, on a platform shown as unrecorded. `TEST-223`, `TEST-224`.

- **REQ-080**: Every node shall have a separate test status for each platform, from that platform's results alone, and no status combining platforms. When the configuration declares platforms, a node has a status for each of them; when it declares none, a node has a status only for each platform that produced results for the tests beneath it, and a node whose tests have no results on any platform is shown as never run.
  - Acceptance criteria:
    - **AC-196**: Given declared platforms linux and windows, and a test that failed on Linux and later passed on Windows, when its results are derived, then it has not passed on Linux and has passed on Windows, and nothing combines the two. `TEST-225`.
    - **AC-197**: Given declared platforms linux and windows, and a test that passed on Linux and was later skipped on Windows, when its results are derived, then it counts as passed on Linux and not passed on Windows, and its details show that it was skipped on Windows. `TEST-226`.
    - **AC-198**: Given declared platforms, when a node is shown in the review UI, then it shows one icon for each declared platform, in the order the configuration lists them, coloured by how many of the tests beneath it passed on that platform, and no numbers. `TEST-227`.
    - **AC-199**: Given no declared platforms, when the review UI is shown, then each node shows an icon only for the platforms that produced results for the tests beneath it, with every test beneath it counting towards each of those platforms, and a node whose tests have no results on any platform shows Never run in red. `TEST-228`.

- **REQ-088**: A test excluded from a platform shall not count towards any node's results on that platform, and results reported for it there shall be ignored. A node whose tests are all excluded from a platform is not applicable on it.
  - Acceptance criteria:
    - **AC-222**: Given declared platforms linux, windows and macos, and a feature with nine tests of which one is excluded from windows and skipped there, when results are derived, then on Windows the feature counts eight tests, and all passed when those eight passed. `TEST-251`.
    - **AC-223**: Given a test excluded from windows that reports a result on Windows, when results are derived, then that result counts towards no node on Windows. `TEST-252`.
    - **AC-224**: Given a node whose tests are all excluded from a platform, when results are derived, then it is not applicable on that platform, rather than having passed or not. `TEST-253`.

### FEAT-036 — Expect test results from configured platforms (implemented)

Lets a repository declare in its configuration the platforms it tests on. Each declared platform gets its own result, a declared platform without results shows as never run, and results from other platforms are ignored.
Status reason: Implemented and passing on Linux, Windows and macOS in CI.


Requirements:

- **REQ-081**: The system shall read an optional list of platforms from the configuration file. When it lists platforms, a test with no result on a listed platform shall be never run on that platform, results from runs on other platforms shall count towards no result, and the test-results report shall say how many runs it ignored.
  - Acceptance criteria:
    - **AC-200**: Given declared platforms linux, windows and macos, and a test with results only from Linux and Windows, when its results are derived, then it counts as not passed on macOS and its Linux and Windows results are unaffected. `TEST-229`.
    - **AC-201**: Given declared platforms linux and windows, and a run on macOS, when results are derived, then the macOS run counts towards no result and the test-results report says that one run from an undeclared platform was ignored. `TEST-230`.
    - **AC-202**: Given no declared platforms, and a requirement with two tests, one passed only on Linux and the other failed only on Windows, when the requirement's results are derived, then one of its two tests passed on Linux and none on Windows. `TEST-231`.
    - **AC-203**: Given declared platforms and a test that failed on one of them, when the model tree is shown, then no node above the test shows that platform in green, and its other platforms are unaffected. `TEST-232`.

### FEAT-037 — Import test results from other sources (implemented)

Copies test runs into the local test-events folder from the sources a repository lists in its configuration, such as a shared folder, so they count alongside local runs, and tells an open review UI. Each CI system that sources can fetch from is a feature of its own. No source is used unless one is configured.
Status reason: Implemented and tested on Windows; CI tests it on Linux, Windows and macOS.


Requirements:

- **REQ-083**: The system shall provide fetch-test-results, which copies test runs from each source listed in the configuration file into the local test-events folder, leaving each run's file unchanged and recording which source it came from.
  - Acceptance criteria:
    - **AC-207**: Given no sources in the configuration, when fetch-test-results runs, then it reports that no sources are configured, writes nothing and succeeds. `TEST-236`.
    - **AC-208**: Given configured sources, when fetch-test-results runs twice, then each run is copied once and the second run copies nothing new. `TEST-237`.
    - **AC-209**: Given an imported run, when the review UI or test-results report shows its results, then they count like local results and show the name of the source they came from. `TEST-238`.
    - **AC-210**: Given two sources of which one fails, when fetch-test-results runs, then the other source's runs are still copied, the failure is reported with the failing source's name, and the command exits non-zero. `TEST-239`.
    - **AC-211**: Given a fetched file that is not a valid test result file, when it is imported, then it is skipped and reported, and the other files are imported. `TEST-240`.

- **REQ-084**: A folder source shall import every test run file in the folder named by its path.
  - Acceptance criteria:
    - **AC-212**: Given a folder source whose folder contains test run files, when fetch-test-results runs, then every run file in it is imported; and given a folder that does not exist, then that source fails with a message naming the folder. `TEST-241`.

- **REQ-086**: When fetch-test-results imports at least one run, it shall publish a notification over the repository's channel, so an open review UI shows the imported results without a page reload.
  - Acceptance criteria:
    - **AC-217**: Given the review UI is open, when fetch-test-results imports one or more runs, then the UI shows their results within two seconds without a page reload. `TEST-246`.
    - **AC-218**: Given fetch-test-results imports no new runs, when it finishes, then it publishes no notification. `TEST-247`.

### FEAT-038 — Import test results from GitHub Actions (implemented)

Lets fetch-test-results import the test results kept by GitHub Actions workflow runs, through a github-actions test result source that follows the rules every CI source follows.
Status reason: The github-actions source, its artifact matching and API address are implemented and tested.


Requirements:

- **REQ-085**: A github-actions source shall follow the rules every CI source follows: it imports only the results kept by workflow runs for the checked-out commit, reads its token only from the environment variable the configuration names, and never shows or stores that token.
  - Acceptance criteria:
    - **AC-213**: Given a github-actions source whose workflow has runs for the current commit that kept test results under the configured artifact name, when fetch-test-results runs, then the test run files in each of those artifacts are imported. `TEST-242`.
    - **AC-214**: Given a github-actions source whose workflow has runs only for other commits, when fetch-test-results runs, then nothing is imported and the source reports that no runs were found for the current commit. `TEST-243`.
    - **AC-215**: Given a github-actions source whose token environment variable is not set, when fetch-test-results runs, then the source fails with a message naming the variable, without contacting GitHub. `TEST-244`.
    - **AC-216**: Given a github-actions source with a token in its environment variable, when fetch-test-results runs, then the token does not appear in its output, in the test-events folder or in any other file it writes. `TEST-245`.

- **REQ-092**: A github-actions source shall name a GitHub repository, a workflow file and an artifact name, and shall import the artifacts of that workflow's runs whose names are the artifact name, or the artifact name followed by a hyphen and a suffix such as the platform. It shall use GitHub's public API unless the configuration names another API address, such as a GitHub Enterprise Server.
  - Acceptance criteria:
    - **AC-236**: Given a workflow run with artifacts named test-events-Linux, test-events-Windows and coverage, and a github-actions source whose artifact name is test-events, when fetch-test-results runs, then the run files in the two test-events artifacts are imported and the coverage artifact is not downloaded. `TEST-265`.
    - **AC-237**: Given a github-actions source that names another API address, when fetch-test-results runs, then every request goes to that address. `TEST-266`.

### FEAT-039 — Import test results from Azure Pipelines (defining)

Lets fetch-test-results import the test results kept by Azure Pipelines runs, through an azure-pipelines test result source that follows the rules every CI source follows.
Status reason: Specified so the design is kept; implementation is deferred.


Requirements:

- **REQ-093**: An azure-pipelines source shall name an Azure DevOps organisation URL, a project, a pipeline and an artifact name, and shall import the pipeline artifacts of that pipeline's runs for the checked-out commit whose names are the artifact name, or the artifact name followed by a hyphen and a suffix such as the platform. It shall accept either a personal access token or a Microsoft Entra access token in the named environment variable.
  - Acceptance criteria:
    - **AC-238**: Given an azure-pipelines source, when fetch-test-results runs, then it imports run files only from runs of the named pipeline in the named project for the current commit, and only from artifacts matching the artifact name. `TEST-267`.
    - **AC-239**: Given a personal access token, or a Microsoft Entra access token such as one from az account get-access-token, in the named environment variable, when fetch-test-results runs, then it authenticates with that token. `TEST-268`.
    - **AC-240**: Given an azure-pipelines source whose organisation URL names an Azure DevOps Server collection rather than dev.azure.com, when fetch-test-results runs, then every request goes to that server. `TEST-269`.
    - **AC-241**: Given an azure-pipelines source missing its organisation URL, project, pipeline, artifact or token variable, when the configuration is loaded, then it is rejected with a message naming the file and the setting. `TEST-270`.

- **REQ-094**: An azure-pipelines source shall follow the rules every CI source follows: it imports only results kept by runs for the checked-out commit, reads its token only from the environment variable the configuration names, and never shows or stores that token.
  - Acceptance criteria:
    - **AC-242**: Given an azure-pipelines source whose pipeline has runs for the current commit that kept test results under the configured artifact name, when fetch-test-results runs, then the test run files in each of those artifacts are imported. `TEST-271`.
    - **AC-243**: Given an azure-pipelines source whose pipeline has runs only for other commits, when fetch-test-results runs, then nothing is imported and the source reports that no runs were found for the current commit. `TEST-272`.
    - **AC-244**: Given an azure-pipelines source whose token environment variable is not set, when fetch-test-results runs, then the source fails with a message naming the variable, without contacting Azure DevOps. `TEST-273`.
    - **AC-245**: Given an azure-pipelines source with a token in its environment variable, when fetch-test-results runs, then the token does not appear in its output, in the test-events folder or in any other file it writes. `TEST-274`.

### FEAT-059 — Record test results from any test runner

Enables repositories whose test scenarios do not run under vitest — for example Pi Roam plugins testing under node:test — to record their marked scenarios' results locally, in the same event format the vitest reporter writes, so traceability, test status and the delivery done-gate work for every consumer.

Requirements:

- **REQ-169**: The package shall offer a supported way to record one test run's results from any runner: given the marked scenarios' ids and outcomes, it writes the run's events to the configured test-events folder in the same format as the vitest reporter, so later commands read them without knowing which framework ran.
  - Acceptance criteria:
    - **AC-518**: Given a runner outside vitest has its scenarios' outcomes, when it records them through the supported way, then a run's events are written to the configured test-events folder with the same schema as a vitest run, one event per marked scenario plus the run's start. `TEST-542`, `TEST-543`, `TEST-544`.
    - **AC-519**: Given recorded events from a non-vitest runner, when product-factory commands read the results, then they load without error and report the framework as what ran, not as vitest. `TEST-545`.
    - **AC-520**: Given a scenario whose result is recorded twice, when the later recording supersedes the earlier one, then the projection shows only the latest outcome, and an unmarked test in the same run changes nothing. `TEST-546`.

- **REQ-170**: The recorded results shall feed the existing projections unchanged: test status, coverage and the delivery done-gate treat a locally recorded pass like a vitest-recorded one.
  - Acceptance criteria:
    - **AC-521**: Given a criteria deliverable whose scenarios all have locally recorded passing results from a non-vitest runner, when set-deliverable-status done runs, then the done-gate passes on that evidence, naming the run and its platform. `TEST-547`.
    - **AC-522**: Given a recorded pass later reworded away by changing the scenario or its criterion, when the projection computes the test status, then the result counts as needing a rerun, exactly as a vitest-recorded one would. `TEST-548`.

## CAP-005 — Use Product Factory in other repositories (delivered)

Enables teams to install Product Factory into an existing repository as an npm package and use its commands, review UI and test reporting there.
Status reason: Every feature is implemented, and version 0.1.0 is published to npm as @richardthombs/product-factory. Azure Pipelines test results (FEAT-039) remain deferred.


### FEAT-029 — Package the tooling as an npm package (implemented)

Publishes the command line, review UI and test reporting as one npm package, @richardthombs/product-factory, providing a single product-factory command.
Status reason: The package installs and runs every sub-command from compiled code, lists them all in --help, and contains the compiled code, built review UI, schemas, templates and licence texts and nothing else.


Requirements:

- **REQ-059**: The system shall be distributed as a single npm package, @richardthombs/product-factory, providing one product-factory command with a sub-command for each existing command.
  - Acceptance criteria:
    - **AC-147**: Given the package is installed in a repository, when product-factory --help is run, then it lists every sub-command, and product-factory --version prints the package version. `TEST-141`, `TEST-142`.
    - **AC-148**: Given the package is installed, when any sub-command runs, then it runs compiled JavaScript and needs neither TypeScript nor tsx. `TEST-143`, `TEST-144`.
    - **AC-149**: Given the package is installed, when a sub-command is run, then it accepts the same options and returns the same exit codes as the equivalent command in this repository. `TEST-145`, `TEST-146`, `TEST-147`.

- **REQ-060**: The package shall provide the vitest reporter at @richardthombs/product-factory/vitest.
  - Acceptance criteria:
    - **AC-150**: Given another repository whose vitest configuration adds ProductTestReporter from @richardthombs/product-factory/vitest, when its marked tests run, then their results are written to that repository's test-events folder. `TEST-148`.

- **REQ-061**: The package shall declare the Node versions it supports and contain only the files needed to run it.
  - Acceptance criteria:
    - **AC-151**: Given the packed package, when its contents are listed, then it contains compiled code, the built review UI, schemas and templates, and no tests, unneeded sources, or this repository's product events or product model. `TEST-149`, `TEST-150`.
    - **AC-152**: Given an unsupported Node version, when a product-factory command is run, then it stops and names the supported versions. `TEST-151`.

### FEAT-030 — Configure Product Factory per repository (implemented)

Lets each repository choose where Product Factory keeps its files, and lets commands run from any folder in the repository.
Status reason: Commands, the review UI and the test reporter find the repository root from any subfolder and use the folders named in product-factory.config.json.


Requirements:

- **REQ-062**: The system shall find the repository root by walking up from the current folder to the nearest folder containing a Product Factory configuration file, a product-events folder or .git, so commands can be run from any subfolder.
  - Acceptance criteria:
    - **AC-153**: Given a repository using Product Factory, when any command is run from a subfolder, then it reads and writes the same folders as when run from the repository root. `TEST-152`, `TEST-153`.

- **REQ-063**: The system shall read an optional configuration file that sets the locations of the product events, product model, test events and branch-delta folders, defaulting to the standard layout.
  - Acceptance criteria:
    - **AC-154**: Given no configuration file, when a command runs, then it uses product-events, product-model, test-events and branch-delta at the repository root. `TEST-154`.
    - **AC-155**: Given a configuration file naming other folders, when any command, the review UI or the test reporter runs, then it uses those folders. `TEST-155`, `TEST-156`.
    - **AC-156**: Given an invalid configuration file, when a command runs, then it stops with an error naming the problem and writes nothing. `TEST-157`.

- **REQ-078**: The configuration file shall be a JSON file named product-factory.config.json at the repository root, and the package shall publish a JSON Schema describing every setting, including the test result settings.
  - Acceptance criteria:
    - **AC-192**: Given a repository without product-factory.config.json, when any command runs, then every setting has its default and no expected platforms or test result sources are configured. `TEST-219`.
    - **AC-193**: Given the published configuration schema, when each configuration example in the documentation is checked against it, then it is valid; and when a configuration with an unknown setting or a value of the wrong type is checked, then it is invalid. `TEST-220`, `TEST-221`.

### FEAT-031 — Set up an existing repository (implemented)

Adds Product Factory to an existing Git repository with product-factory init: folders, ignore rules, line-ending rules, agent instructions, a pre-push check and a pinned version, and, only if chosen, expected platforms and a CI pipeline for GitHub Actions or Azure Pipelines with a matching test result source. Choices are given as options, or as answers to questions with --interactive.
Status reason: AC-496 built in WP-024.


Requirements:

- **REQ-064**: The system shall provide product-factory init, which adds Product Factory to an existing Git repository without disturbing its existing files.
  - Acceptance criteria:
    - **AC-157**: Given a Git repository without Product Factory, when init is run, then it creates product-events and product-model and adds test-events and branch-delta to .gitignore. `TEST-158`, `TEST-159`.
    - **AC-158**: Given a repository where init has already been run, when it is run again, then no existing file is overwritten and nothing is duplicated. `TEST-160`.
    - **AC-159**: Given a product name and description, when init is run with them, then it records the product; given a repository that already has product events, when init is asked to record a product, then it refuses and explains. `TEST-161`, `TEST-162`.
    - **AC-160**: Given a folder that is not a Git repository, when init is run, then it stops and explains that Product Factory needs Git. `TEST-163`.

- **REQ-065**: The system shall add Product Factory's agent instructions to AGENTS.md between delimiter comments that name the instructions' version, so later versions can find and replace exactly that block.
  - Acceptance criteria:
    - **AC-161**: Given a repository without AGENTS.md, when init is run, then AGENTS.md is created containing the instructions between BEGIN and END delimiter comments that include the instructions' version. `TEST-164`.
    - **AC-162**: Given an AGENTS.md with other content, when init is run, then the instructions are added between the delimiters and the existing content is unchanged. `TEST-165`.
    - **AC-163**: Given an AGENTS.md containing an older version of the instructions, when init is run, then only the text between the delimiters is replaced. `TEST-166`.
    - **AC-164**: Given delimiters that are incomplete or duplicated, when init is run, then AGENTS.md is not changed and the problem is explained. `TEST-167`, `TEST-168`.
    - **AC-165**: Given text between the delimiters that was edited by hand, when init would replace it, then it is left unchanged unless replacement is explicitly requested. `TEST-169`.

- **REQ-066**: The system shall install a pre-push Git hook that validates the product events, rebuilds the product model, checks it is up to date and reconciles against the target branch, and, only when a CI system is chosen, a pipeline for that CI system that runs the same checks on pull requests.
  - Acceptance criteria:
    - **AC-166**: Given init has been run, when a push to the default branch is attempted with product events that are invalid or a product model that is out of date, then the pre-push hook blocks it. `TEST-170`, `TEST-171`.
    - **AC-167**: Given init was run with a CI system chosen, when a pull request is opened, then the pipeline that init wrote runs the same checks. `TEST-172`, `TEST-275`.
    - **AC-168**: Given an existing pre-push hook, or an existing pipeline file with the name init would use for the chosen CI system, when init is run, then it is not overwritten and init explains how to add the checks to it. `TEST-173`, `TEST-174`, `TEST-276`.
    - **AC-301**: Given a repository with a package.json, when init is run, then it adds a prepare script that turns the pre-push hook on whenever npm install runs; given a package.json that already has a prepare script, then that script is unchanged and init explains what to add to it. `TEST-337`.
    - **AC-302**: Given a repository whose Git hooks already run from another folder, or that has active hooks in .git/hooks, when init is run, then it writes .githooks/pre-push but does not change which folder Git runs hooks from, and explains how to run the Product Factory check from the existing hooks. `TEST-338`.

- **REQ-067**: The system shall pin the Product Factory version used by each repository, so every clone, hook and CI run uses the same version.
  - Acceptance criteria:
    - **AC-169**: Given a repository with a package.json, when init is run, then the package is added as a development dependency at the exact running version. `TEST-175`.
    - **AC-170**: Given a repository without a package.json, when init is run, then the hook, and any pipeline it writes, run the package at the exact version that installed them. `TEST-176`.
    - **AC-303**: Given a repository whose package.json is Product Factory's own package, when init is run, then it does not add Product Factory to that package.json as a dependency of itself. `TEST-339`.

- **REQ-074**: The system shall provide product-factory check, which validates the product events, rebuilds the product model, checks that the committed model is up to date and reconciles against a given base branch; the pre-push hook and any pipeline that init writes run it.
  - Acceptance criteria:
    - **AC-181**: Given a repository whose events are valid, whose committed model is up to date and which has no reconciliation conflicts, when product-factory check is run with a base branch, then it exits successfully. `TEST-192`.
    - **AC-182**: Given invalid events, an out-of-date committed model or a reconciliation conflict, when product-factory check is run, then it exits non-zero and says which check failed. `TEST-193`.
    - **AC-183**: Given init has been run, when the pre-push hook and any pipeline it wrote are inspected, then each runs product-factory check rather than its own list of checks. `TEST-194`.
    - **AC-300**: Given a repository with no product events yet, when product-factory check is run, then it exits successfully and says there is nothing to check yet. `TEST-336`.

- **REQ-082**: The pipeline that init writes for the chosen CI system shall run the tests on each expected platform in the configuration file, or on a Linux agent alone if none are listed, and keep each platform's test results as an artifact that the test result source init adds will find.
  - Acceptance criteria:
    - **AC-204**: Given expected platforms linux, windows and macos and a chosen CI system, when init writes its pipeline, then the pipeline runs the tests on Linux, Windows and macOS agents. `TEST-233`, `TEST-277`.
    - **AC-205**: Given no expected platforms and a chosen CI system, when init writes its pipeline, then the pipeline runs the tests on a Linux agent only. `TEST-234`, `TEST-278`.
    - **AC-206**: Given the pipeline that init writes, when it runs, then each platform's test-events folder is kept as an artifact named so that the test result source init adds finds it. `TEST-235`, `TEST-279`.

- **REQ-095**: init shall accept optional choices of the platforms the repository expects test results from and of a CI system, either github-actions or azure-pipelines. Without a CI system it writes no pipeline and configures no test result source. With one, it writes that CI system's pipeline and adds a matching test result source to the configuration file, unless asked not to add the source.
  - Acceptance criteria:
    - **AC-246**: Given init is run without --ci, when it finishes, then it has written no pipeline file and the configuration lists no test result sources. `TEST-280`.
    - **AC-247**: Given init is run with --ci github-actions or --ci azure-pipelines, when it finishes, then it has written that CI system's pipeline and added to the configuration file a test result source of the same type whose settings find the results that pipeline keeps, taking the repository's location from its origin remote. `TEST-281`, `TEST-282`.
    - **AC-248**: Given init is run with a CI system and --no-test-results-source, when it finishes, then the pipeline is written and no test result source is added. `TEST-283`.
    - **AC-249**: Given a repository where init was run without a CI system, when init is run again with one, then the pipeline and source are added and nothing else changes; and when it is run again with the same choice, nothing is added twice. `TEST-284`.
    - **AC-250**: Given the settings for the source cannot be worked out, for example because the origin remote is not hosted by the chosen CI system, when init runs, then it still writes the pipeline, adds no source, and explains which settings to add. `TEST-285`.
    - **AC-251**: Given an existing pipeline file with the name init would use, when init is run with that CI system, then the file is unchanged, the source is still added, and init explains how to make the pipeline keep the results the source looks for. `TEST-286`.
    - **AC-252**: Given init is run with --platform linux --platform windows, when it finishes, then the configuration file expects linux and windows, in that order; and given no --platform, then it declares no expected platforms. `TEST-287`.
    - **AC-253**: Given an unknown CI system or an invalid platform name, when init runs, then it stops, names the problem and the allowed values, and changes nothing. `TEST-288`.

- **REQ-096**: With --interactive, init shall ask about each choice that was not given as an option, offering the same choices with the same defaults; without --interactive, init shall ask nothing and never wait for input.
  - Acceptance criteria:
    - **AC-254**: Given --interactive in a repository without product events, when init runs, then it asks for the product's name and description, the expected platforms, the CI system, with none as the default, and, if a CI system is chosen, whether to fetch its test results, with yes as the default; and the answers have the same effect as the equivalent options. `TEST-289`, `TEST-290`.
    - **AC-255**: Given --interactive together with options, when init runs, then it does not ask about the choices the options already made. `TEST-291`.
    - **AC-256**: Given init without --interactive, when it runs, then it asks nothing and does not wait for input. `TEST-292`.

- **REQ-097**: The system shall add Product Factory's line-ending rules to .gitattributes between delimiter comments that name the rules' version, so later versions can find and replace exactly that block. The rules keep the product events and product model folders, wherever the configuration puts them, with LF line endings on every platform, as the commands write them.
  - Acceptance criteria:
    - **AC-257**: Given a repository without .gitattributes, when init is run, then .gitattributes is created containing the rules between BEGIN and END delimiter comments that include the rules' version. `TEST-293`.
    - **AC-258**: Given a .gitattributes with rules of its own, when init is run, then Product Factory's rules are added between the delimiters and the existing content is unchanged. `TEST-294`.
    - **AC-259**: Given a .gitattributes containing an older version of Product Factory's rules, when init is run, then only the text between the delimiters is replaced. `TEST-295`.
    - **AC-260**: Given delimiters in .gitattributes that are incomplete or duplicated, when init is run, then .gitattributes is not changed and the problem is explained. `TEST-296`.
    - **AC-261**: Given text between the delimiters in .gitattributes that was edited by hand, when init would replace it, then it is left unchanged unless replacement is explicitly requested. `TEST-297`.
    - **AC-262**: Given a configuration naming other folders for the product events and product model, when init writes the rules, then they name those folders. `TEST-298`.
    - **AC-263**: Given a clone with core.autocrlf=true and the rules in place, when commands write product events and rebuild the product model and the result is committed and checked out again, then Git gives no line-ending warnings and the files are byte-for-byte as the commands wrote them. `TEST-299`.
    - **AC-496**: Given todo events and TODO.md, when init writes the line-ending rules, then they also keep the todo events folder and TODO.md with LF line endings, wherever the configuration puts them. `TEST-534`.

- **REQ-099**: The system shall add Product Factory's ignore rules to .gitignore between delimiter comments that name the rules' version, so later versions can find and replace exactly that block. The rules ignore the test events and branch-delta folders, wherever the configuration puts them.
  - Acceptance criteria:
    - **AC-265**: Given a repository without .gitignore, when init is run, then .gitignore is created containing the ignore rules between BEGIN and END delimiter comments that include the rules' version. `TEST-301`.
    - **AC-266**: Given a .gitignore with rules of its own, when init is run, then Product Factory's rules are added between the delimiters and the existing content is unchanged. `TEST-302`.
    - **AC-267**: Given a .gitignore containing an older version of Product Factory's rules, when init is run, then only the text between the delimiters is replaced. `TEST-303`.
    - **AC-268**: Given delimiters in .gitignore that are incomplete or duplicated, when init is run, then .gitignore is not changed and the problem is explained. `TEST-304`.
    - **AC-269**: Given text between the delimiters in .gitignore that was edited by hand, when init would replace it, then it is left unchanged unless replacement is explicitly requested. `TEST-305`.
    - **AC-270**: Given a configuration naming other folders for the test events and branch-delta output, when init writes the rules, then they name those folders. `TEST-306`.

### FEAT-032 — Serve the review UI from the package (implemented)

Serves the review UI from files built when the package is published, with no development server at runtime.
Status reason: product-factory review serves the review UI built into the package, without Vite, on port 5180 or the port given, makes no requests elsewhere, and explains a port in use.


Requirements:

- **REQ-068**: The system shall provide product-factory review, which serves the review UI from files built when the package was published, without Vite at runtime.
  - Acceptance criteria:
    - **AC-171**: Given the package is installed, when product-factory review is run, then the review UI is served on port 5180, or the port given, and Vite is not needed. `TEST-177`, `TEST-178`.
    - **AC-172**: Given the review UI is open, when its page loads and refreshes, then it makes no requests to anywhere but the local server. `TEST-179`, `TEST-180`.
    - **AC-277**: Given another program is already using the port, when product-factory review is run with that port, then it stops with a message naming the port and explaining how to choose another. `TEST-313`.

### FEAT-033 — Release the package (implemented)

Publishes versioned releases of @richardthombs/product-factory to public npm, with smoke tests, licences and compatibility guarantees.
Status reason: A version can be released with one command, npm run release -- <x.y.z>, which checks, prepares, commits, tags and reports the release, and resumes after a failure (REQ-112).


Requirements:

- **REQ-069**: The system shall be published to the public npm registry as @richardthombs/product-factory by a GitHub Actions workflow when a semantic version tag is pushed.
  - Acceptance criteria:
    - **AC-173**: Given a vX.Y.Z tag on main, when the release workflow runs, then version X.Y.Z is published; if the package version does not match the tag, the workflow fails and publishes nothing. `TEST-181`, `TEST-182`.

- **REQ-070**: Before publishing, the release workflow shall install the packed package into a temporary repository and use it end to end, publishing nothing if any step fails.
  - Acceptance criteria:
    - **AC-174**: Given a packed package, when the release workflow runs, then it installs it into a new temporary Git repository and runs init, records a product and a capability, rebuilds, runs test-results and starts and stops the review UI, all successfully, before publishing. `TEST-183`, `TEST-184`.

- **REQ-071**: The tool shall be licensed GPL-3.0-or-later, the vitest reporter LGPL-3.0-or-later, and the files init generates and the JSON Schemas the package publishes MIT-0, each stated in the package and in the files it covers.
  - Acceptance criteria:
    - **AC-175**: Given the published package, when its licence information is inspected, then the package declares GPL-3.0-or-later for the tool, LGPL-3.0-or-later for the vitest reporter and MIT-0 for the templates and JSON Schema, and includes each licence text. `TEST-185`.
    - **AC-176**: Given a file or block that init writes into a repository, other than the configuration file, when it is inspected, then it states that it is licensed MIT-0. `TEST-186`.

- **REQ-072**: Each release shall read every event store written by earlier releases, and refuse to work with events it does not understand.
  - Acceptance criteria:
    - **AC-177**: Given an event store written by an earlier release, when a later release validates and projects it, then it succeeds without the store being changed. `TEST-187`.
    - **AC-178**: Given an event store containing an event type or event format version that the installed release does not know, when any command runs, then it stops with a message naming what it does not recognise and suggesting an upgrade. `TEST-188`, `TEST-189`.

- **REQ-075**: Every product event shall record the version of the event format it was written in, and each release shall state the newest event format version it supports.
  - Acceptance criteria:
    - **AC-184**: Given any command that writes a product event, when the event is written, then it records the current event format version. `TEST-195`.
    - **AC-185**: Given a product event with no recorded format version, when it is validated, then it is treated as event format version 1 and accepted without being rewritten. `TEST-196`.
    - **AC-186**: Given the installed release, when product-factory --version is run, then it shows the newest event format version it supports. `TEST-197`.

- **REQ-076**: Each release shall add a sample event store written by that release to the repository's compatibility fixtures, and every later release shall be tested against all of them before it is published.
  - Acceptance criteria:
    - **AC-187**: Given the fixture command is run with a release's package, when it completes, then it writes a sample event store using every event type, named after that release's version, using only that release's commands. `TEST-198`.
    - **AC-188**: Given a version tag, when the release workflow runs, then it fails and publishes nothing unless the compatibility fixtures include a sample store written by that version. `TEST-199`.
    - **AC-189**: Given the compatibility fixtures, when the test suite runs, then every sample store is validated and projected by the current code. `TEST-200`.

- **REQ-111**: The system shall provide one release command, npm run release, that runs the release checks, tests, build, pack, smoke test and publish in order, in the same way on Linux, Windows and macOS.
  - Acceptance criteria:
    - **AC-304**: Given a release tag and --dry-run, when the release command runs, then it runs the checks, tests, build, pack and smoke test in that order, and stops before publishing, saying what it would publish. `TEST-340`.
    - **AC-305**: Given a step of the release command fails, when it runs, then it stops at that step, runs none of the later steps, and publishes nothing. `TEST-341`.
    - **AC-306**: Given a release tag, when the release workflow runs, then it runs the release command with --dry-run on Linux, Windows and macOS, and publishes once, only after all three have passed. `TEST-342`.
    - **AC-307**: Given --rehearse instead of a tag, when the release command runs, then it checks that a compatibility fixture exists for the version in package.json, runs the tests, build, pack and smoke test, and stops without a publish step. `TEST-343`.
    - **AC-308**: Given the release workflow is started by hand, when it runs, then it rehearses the release on Linux, Windows and macOS for the checked-out commit, without needing a tag, and never publishes. `TEST-344`.

- **REQ-112**: The system shall release a given version with one command, npm run release -- <x.y.z>, that checks the repository, sets the version, writes its compatibility fixture, commits and pushes to main, tags and pushes the tag, and reports whether the release workflow published it.
  - Acceptance criteria:
    - **AC-309**: Given npm run release -- <x.y.z>, when the checkout is not main, has uncommitted changes, differs from origin/main, names a version neither higher than the one in package.json nor an unpublished release being resumed, names a version npm already has, or the GitHub CLI cannot confirm that CI passed for the checked-out commit, then it says which and changes no files, commits or tags. `TEST-345`.
    - **AC-310**: Given a version that passes the checks, when the release command runs, then it sets the version in package.json and package-lock.json, writes that version's compatibility fixture from the package it packs, and commits both to main in one commit named Release <x.y.z>. `TEST-346`.
    - **AC-311**: Given the push to main fails, for example because the pre-push hook's checks or tests fail, when the release command runs, then it reports the failure and creates no tag. `TEST-347`.
    - **AC-312**: Given the tag is pushed, when the release workflow finishes, then the release command ends with Published <x.y.z> if it published, or otherwise with the step that failed and a link to the run, exiting with an error. `TEST-348`.
    - **AC-313**: Given a version that is set and tagged but not on npm, when the release command runs again for that version, then it rewrites the compatibility fixture if the package now writes it differently, commits any change, moves the tag to the new commit locally and on GitHub, and releases again; it never moves the tag of a version npm has. `TEST-349`.

### FEAT-034 — Use the packaged tooling in this repository (implemented)

Makes this repository manage its own product model with the built package, the same way other repositories do.
Status reason: This repository runs its own product model with the product-factory command built from the same commit, in its npm scripts, pre-push hook and CI, and its AGENTS.md, .gitattributes, .gitignore and pre-push hook hold the blocks init writes.


Requirements:

- **REQ-073**: This repository shall manage its own product model with the product-factory command built from the same commit, the same way other repositories use the package.
  - Acceptance criteria:
    - **AC-179**: Given a commit in this repository, when CI validates and rebuilds its product model, then it uses the product-factory command built from that commit. `TEST-190`.
    - **AC-180**: Given this repository's AGENTS.md, when it is compared with what init writes, then its Product Factory instructions are the ones init writes, between the same delimiters. `TEST-191`.

- **REQ-098**: This repository's .gitattributes shall contain the Product Factory block that init writes, between the same delimiters, with this repository's own rules outside it.
  - Acceptance criteria:
    - **AC-264**: Given this repository's .gitattributes, when it is compared with what init writes, then its Product Factory rules are the ones init writes, between the same delimiters, and the repository's own rules are outside them. `TEST-300`.

- **REQ-100**: This repository's .gitignore shall contain the Product Factory block that init writes, between the same delimiters, with this repository's own entries outside it.
  - Acceptance criteria:
    - **AC-271**: Given this repository's .gitignore, when it is compared with what init writes, then its Product Factory entries are the ones init writes, between the same delimiters, and the repository's own entries are outside them. `TEST-307`.

## CAP-006 — Work on the product model through MCP (delivered)

Enables agents to query, search and change the product model through an MCP server hosted by the review UI's server at /mcp.
Status reason: All four features are implemented: /mcp on the review server, looking up, searching and changing the product model.


### FEAT-042 — Serve MCP from the review server (implemented)

Hosts a stateless MCP server, using Streamable HTTP, at /mcp on the review UI's server, accepting requests only from the server's own address or loopback.
Status reason: The review server serves a stateless MCP server at /mcp, refusing other hosts and origins, and offering change tools only on loopback (part 2 of docs/cap006_implementation_plan.md).


Requirements:

- **REQ-114**: The system shall serve a stateless MCP server, using Streamable HTTP, at /mcp on the same server and port as the review UI whenever review-ui runs, and shall show its address when the server starts.
  - Acceptance criteria:
    - **AC-322**: Given review-ui is started, when it reports where it is listening, then its output also gives the MCP address, which is the UI's address followed by mcp. `TEST-359`.
    - **AC-323**: Given a running review server, when an MCP client initialises and lists the tools at /mcp, then the server answers both without giving a session id. `TEST-360`.
    - **AC-324**: Given a running review server, when a GET request is made to /mcp, then it is refused with status 405. `TEST-361`.

- **REQ-115**: The system shall refuse any MCP request whose Host header, or Origin header when present, names anything other than a loopback address or the address the review server listens on, and shall offer no tools that change the product model unless the review server listens only on a loopback address.
  - Acceptance criteria:
    - **AC-325**: Given a review server listening on 127.0.0.1, when an MCP request arrives whose Host header names another host, then it is refused with status 403 and no tool runs. `TEST-362`.
    - **AC-326**: Given a review server listening on 127.0.0.1, when an MCP request arrives whose Origin header names another site, then it is refused with status 403 and no tool runs. `TEST-363`.
    - **AC-327**: Given a review server listening on an address other than loopback, when a client lists the tools, then only tools that query or search are listed, and calling a tool that changes the product model is refused without writing an event. `TEST-364`.

### FEAT-043 — Change the product model through MCP (implemented)

Offers one MCP tool for each command that creates, changes, moves or deprecates an entity or sets a status, with the same effect as the command.
Status reason: One MCP tool for each create, change, move, deprecate and set-status command, running the command's own code one change at a time (part 4 of docs/cap006_implementation_plan.md).


Requirements:

- **REQ-116**: The system shall offer one MCP tool for each create-*, change-*, move-*, deprecate-* and set-*-status command, named as the command with underscores in place of hyphens, taking the command's options as arguments, and writing the same events, with the same checks and refusals, and rebuilding product-model/, as the command does.
  - Acceptance criteria:
    - **AC-328**: Given a running review server, when a client lists the tools, then there is one tool for each of these commands, named as the command with underscores, whose arguments are the command's options other than --events-root, --model-root and --actor-type. `TEST-381`.
    - **AC-329**: Given two identical event stores, when a tool is called on one and the matching command is run on the other with the same arguments, then each writes the same event apart from its timestamp, each rebuilds product-model/ the same way, and the tool's result gives the new event id and any new entity id. `TEST-382`.
    - **AC-330**: Given a call that the matching command would refuse, such as one naming a missing or deprecated entity, when the tool is called, then it returns an error with the command's message and writes no event. `TEST-383`.
    - **AC-331**: Given a review page open on the same server, when a tool writes an event, then the page shows the change without being reloaded. `TEST-384`.

- **REQ-117**: The system shall record every change made through MCP with the actor type agent and, as the actor id, the tool's actor_id argument when given, or otherwise the matching command's default actor id.
  - Acceptance criteria:
    - **AC-332**: Given a tool called with an actor_id, when it writes an event, then the event's actor has type agent and that id; and given a tool called without one, then the event's actor id is the matching command's default. `TEST-385`.

- **REQ-118**: The system shall apply changes made through MCP one at a time, so that changes requested at the same moment never receive the same id.
  - Acceptance criteria:
    - **AC-333**: Given several tools that create entities called at the same moment, when all have finished, then each wrote one event, every new id is different, and the event stream is valid. `TEST-386`.

### FEAT-044 — Look up the product model through MCP (implemented)

Offers MCP tools that return entities, with their context and test status, from a projection the review server keeps in memory.
Status reason: Its timing test now covers search too, which part 3 added.


Requirements:

- **REQ-119**: The system shall offer get_entity, which returns one entity by its id with its name, description or text, the ids of its parents up to the product, its children's ids, its recorded status, its test status on each platform, whether and why it is deprecated, and its changes.
  - Acceptance criteria:
    - **AC-334**: Given an existing entity of any type, from product to test scenario, when get_entity is called with its id, then the result gives each of those details for it. `TEST-365`.
    - **AC-335**: Given an id that does not exist, when get_entity is called with it, then it returns an error saying the id does not exist. `TEST-366`.
    - **AC-336**: Given a deprecated entity, when get_entity is called with its id, then it is returned, marked as deprecated with its reason. `TEST-367`.

- **REQ-120**: The system shall offer list_entities, which lists entities of one type, optionally only those beneath a given entity or with a given recorded status or test status, leaving out deprecated entities unless asked to include them, and returns them a page at a time in id order.
  - Acceptance criteria:
    - **AC-337**: Given a type and the id of an entity above that type, when list_entities is called, then it lists exactly the entities of that type beneath it, in id order. `TEST-368`.
    - **AC-338**: Given a recorded status or a test status, when list_entities is called with it, then it lists only entities with that status. `TEST-369`.
    - **AC-339**: Given deprecated and current entities of a type, when list_entities is called, then deprecated ones are left out unless include_deprecated is true. `TEST-370`.
    - **AC-340**: Given more matches than one page holds, when list_entities is called and each returned cursor is followed, then every match is returned exactly once. `TEST-371`.

- **REQ-121**: The system shall answer every query and search from a projection that the review server keeps in memory, brought up to date before each answer by re-reading only the event files and test result files that changed since it was last built.
  - Acceptance criteria:
    - **AC-341**: Given event files changed without a notification, such as by switching branch, when a query is made, then the answer reflects the files on disk. `TEST-372`.
    - **AC-342**: Given nothing changed since the last query, when another query is made, then no event file or test result file is read again and the projection is not rebuilt. `TEST-373`.
    - **AC-343**: Given a repository of 2,000 events whose projection is already built, when get_entity, list_entities and search are each called with no files changed, then each answers within 200 ms; and after one new event file, within 2 seconds. `TEST-374`.

### FEAT-045 — Search the product model through MCP (implemented)

Offers an MCP tool that finds entities whose text contains the given words.
Status reason: The search tool finds entities containing every word of a query (part 3 of docs/cap006_implementation_plan.md).


Requirements:

- **REQ-122**: The system shall offer search, which finds the entities whose name, description or text contains every word of a query, in any order and ignoring case, optionally only entities of given types, and returns for each its id, its type, the ids of its parents and an extract showing where it matched, listing entities matched by name before others, leaving out deprecated entities unless asked, and returning at most a given number of results.
  - Acceptance criteria:
    - **AC-344**: Given text containing the query's words in a different order and case, when search is called, then the entity is found. `TEST-375`.
    - **AC-345**: Given one entity containing every word of the query and another containing only some, when search is called, then only the first is found. `TEST-376`.
    - **AC-346**: Given a list of types, when search is called with it, then only entities of those types are found. `TEST-377`.
    - **AC-347**: Given one entity matching in its name and another only in its description, when search is called, then the first is listed before the second, and each result's extract shows the matching text. `TEST-378`.
    - **AC-348**: Given a deprecated entity that matches, when search is called, then it is left out unless include_deprecated is true. `TEST-379`.
    - **AC-349**: Given more matches than the limit, when search is called, then it returns that many and says that more were left out. `TEST-380`.

## CAP-007 — Plan delivery of product changes (delivered)

Enables users to turn the product changes proposed on a branch into a plan for delivering them, starting from a branch that reconciles cleanly with the base branch, without prescribing how the changes are implemented.
Status reason: All its features are implemented: branch delta, reconciliation, derived work packages, and recording, reviewing and tracking delivery of work packages, with the Branch delta tab (FEAT-048).


### FEAT-012 — Report branch delta (implemented)

Reports the net product delta between a working branch and a base branch.
Status reason: Base branch events are read from the working tree, with Git used only for the differences; reports are unchanged.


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

- **REQ-090**: branch-delta and reconcile-events shall take the base branch's events from the working tree wherever they are unchanged since the current branch left the base branch, reading from Git only the events the base branch gained or changed since then, so that the number of Git commands they run does not grow with the number of events. They shall stop with an error naming any event file that existed when the current branch left the base branch and has since been changed or removed on it.
  - Acceptance criteria:
    - **AC-227**: Given a base branch with many events and a current branch that adds a few, when the base branch's events are loaded, then the same number of Git commands is run whether the base branch has 20 events or 200, and the events loaded are exactly those on the base branch. `TEST-256`.
    - **AC-228**: Given a base branch that gained or changed events after the current branch left it, when its events are loaded, then those events are read from the base branch, even where the working tree has a file of the same name. `TEST-257`.
    - **AC-229**: Given an event file that existed when the current branch left the base branch, when it has been changed or deleted on the current branch or in the working tree, then branch-delta and reconcile-events stop with an error naming the file and saying that accepted events must not be changed. `TEST-258`.

### FEAT-013 — Derive work packages from branch delta (implemented)

Derives deterministic implementation work packages from the net branch-delta report.
Status reason: Built and covered by passing test scenarios; recorded as implemented now that test status is shown separately.


Requirements:

- **REQ-015**: The system shall derive deterministic work-package proposals from the net branch delta by grouping net changed scope into coherent implementation slices.
  - Acceptance criteria:
    - **AC-024**: Given a net branch delta with changed entities under one feature, when the derive-work-packages helper is run, then it emits a work-package proposal that groups that net changed scope under that feature. `TEST-027`.
    - **AC-025**: Given a net branch delta with changed entities, when the derive-work-packages helper is run, then each derived work package includes its scoped capability, feature, requirement, acceptance-criterion, and test ids together with rationale and dependency information for that net changed scope. `TEST-028`.

### FEAT-015 — Reconcile branch-only events (implemented)

Replays branch-only product events against the latest accepted entity state and reports stale or conflicting proposals before merge.
Status reason: Built and covered by passing test scenarios; recorded as implemented now that test status is shown separately.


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

### FEAT-046 — Record work packages (implemented)

Lets people and agents build up work packages, each a brief for one piece of delivery work, from deliverables that refer to the acceptance criteria they implement, using commands like those for capabilities and features.
Status reason: --brief-file added for multi-line briefs (AC-410, AC-411). AC-363 still waits for the work package status feature.


Requirements:

- **REQ-123**: The system shall let a work package be created and changed, with a WP-nnn id, a name, a brief in Markdown, and an optional size of small, medium or large.
  - Acceptance criteria:
    - **AC-350**: Given a name and a brief, when create-work-package runs, then it allocates the next WP- id, writes one WorkPackageAdded event and rebuilds the model. `TEST-387`.
    - **AC-351**: Given a size other than small, medium or large, when create-work-package or change-work-package runs, then it stops and lists the allowed sizes. `TEST-388`.
    - **AC-352**: Given values that match the current ones, when change-work-package runs, then it stops and explains that nothing would change. `TEST-389`.
    - **AC-410**: Given a brief written in a file, when create-work-package or change-work-package is run with --brief-file naming that file, then the work package's brief is the file's contents, with its line breaks kept. `TEST-415`.
    - **AC-411**: Given both --brief and --brief-file, when create-work-package or change-work-package is run, then it refuses and says to give only one. `TEST-416`.

- **REQ-124**: The system shall let a work package depend on other work packages, and refer to other work packages for context.
  - Acceptance criteria:
    - **AC-353**: Given two work packages, when a dependency of one on the other is added, then the model shows the dependency on the work package that depends. `TEST-390`.
    - **AC-354**: Given a dependency that would create a loop, when it is added, then the command stops and names the work packages in the loop. `TEST-391`.
    - **AC-355**: Given a work package, when it is made to depend on itself or to refer to itself for context, then the command stops. `TEST-392`.
    - **AC-356**: Given an existing dependency or context reference, when it is removed, then the model no longer shows it. `TEST-393`.

- **REQ-125**: The system shall let deliverables be added to a work package, changed, and moved to another work package. Each deliverable has a DEL-nnn id, a kind of criteria, task or owner action, a name and a description; tasks and owner actions also state what done means.
  - Acceptance criteria:
    - **AC-357**: Given a work package, when create-deliverable runs with a kind, a name and a description, then it allocates the next DEL- id and adds the deliverable to that work package. `TEST-394`.
    - **AC-358**: Given a task or owner action without a statement of what done means, when it is created, then the command stops. `TEST-395`.
    - **AC-359**: Given a deliverable, when it is moved to another work package, then it keeps its id and contents. `TEST-396`.

- **REQ-126**: The system shall let acceptance criteria be added to, removed from and moved between criteria deliverables, recording for each criterion its starting revision and target revision with a copy of its text at each, and showing whether it is to be added, changed or removed.
  - Acceptance criteria:
    - **AC-360**: Given a criteria deliverable, when an acceptance criterion is added to it, then the criterion's current revision and text are recorded as its target. `TEST-397`.
    - **AC-361**: Given a base branch on which the criterion existed when the current branch left it, when the criterion is added with that base branch named, then its revision and text at the merge-base of the current branch and the base branch are recorded as its starting revision. `TEST-404`.
    - **AC-362**: Given a base branch on which the criterion did not exist when the current branch left it, when the criterion is added with that base branch named, then it is recorded with no starting revision and shown as to be added. `TEST-405`.
    - **AC-363**: Given no base branch named and a delivered deliverable that contained the criterion, when the criterion is added, then the target revision recorded by the most recently delivered such deliverable is recorded as its starting revision. `TEST-467`.
    - **AC-364**: Given no base branch named and no delivered deliverable that contained the criterion, when the criterion is added, then its starting revision is recorded as unknown. `TEST-398`.
    - **AC-365**: Given a deprecated acceptance criterion, when it is added to a criteria deliverable, then it is shown as to be removed, meaning its behaviour and tests are to be taken out. `TEST-399`.
    - **AC-366**: Given a task or owner action deliverable, when an acceptance criterion is added to it, then the command stops. `TEST-400`.
    - **AC-367**: Given a criterion already in another unfinished deliverable, when it is added, then the command stops and names that deliverable. `TEST-401`.
    - **AC-368**: Given a criterion in one deliverable, when it is moved to another criteria deliverable, then it keeps its recorded revisions and text. `TEST-402`.
    - **AC-369**: Given a criterion in a deliverable, when it is removed, then the deliverable no longer contains it and the criterion can be added to another deliverable. `TEST-403`.

- **REQ-127**: The system shall let a criterion in a deliverable be updated to the criterion's current revision, with a reason.
  - Acceptance criteria:
    - **AC-370**: Given a criterion that has changed since it was added to a deliverable, when it is updated with a reason, then its target revision and text become the current ones and the event records the reason. `TEST-406`.
    - **AC-371**: Given a criterion whose text and deprecation match its recorded target, when it is updated, then the command stops and explains that nothing would change. `TEST-407`.

- **REQ-128**: The system shall show, for each criterion in a deliverable, and for the deliverable and work package containing it, whether the criterion's text, or whether it is deprecated, differs from its recorded target.
  - Acceptance criteria:
    - **AC-372**: Given a criterion changed after it was added to a deliverable, when the model is rebuilt, then the criterion, its deliverable and its work package are shown as out of date. `TEST-408`.
    - **AC-373**: Given a criterion deprecated after it was added to a deliverable as to be added or changed, when the model is rebuilt, then the criterion, its deliverable and its work package are shown as out of date. `TEST-409`.

- **REQ-129**: The system shall write work packages and deliverables to the generated model and make them available through the MCP get_entity and list_entities tools.
  - Acceptance criteria:
    - **AC-374**: Given work package events, when the model is rebuilt, then each work package has its own file in product-model/work-packages/ listing its deliverables, links and criteria. `TEST-410`.
    - **AC-375**: Given a WP- or DEL- id, when MCP get_entity is called with it, then it returns the entity with its contents and every change to it. `TEST-411`.
    - **AC-376**: Given work packages and deliverables, when MCP list_entities is called for either type, then it lists them in id order, a page at a time. `TEST-412`.

- **REQ-130**: The system shall report reconciliation conflicts when a branch's work package events no longer fit the latest state of the base branch.
  - Acceptance criteria:
    - **AC-377**: Given a criterion added to a deliverable on the branch, and added to another unfinished deliverable on the base branch after the branch left it, when reconcile-events runs, then it reports a conflict naming both deliverables. `TEST-413`.
    - **AC-378**: Given a work package or deliverable changed on the branch, and changed on the base branch after the branch left it, when reconcile-events runs, then it reports a conflict, as it does for product entities. `TEST-414`.

### FEAT-047 — Review work packages (implemented)

Shows work packages, their deliverables, links and criteria in the review UI, including which are out of date.
Status reason: AC-462 built: the work package details scroll back to the top when another work package is selected (DEL-028 done at 8596e1f).


Requirements:

- **REQ-136**: The review UI shall have a work packages view, alongside the product model view, that lists every work package with its id, name, size and whether it is out of date.
  - Acceptance criteria:
    - **AC-396** *(deprecated: Size is of little use in the list; AC-443 shows status, progress and test status instead.)*: Given work packages exist, when the work packages view is opened, then it lists every work package in id order, with its id, name, size and number of deliverables. `TEST-417`.
    - **AC-397**: Given no work packages exist, when the work packages view is opened, then it says there are none and names the create-work-package command. `TEST-418`.
    - **AC-398**: Given the work packages view is open, when a work package or deliverable is created or changed, then the view shows the change without being reloaded. `TEST-419`.

- **REQ-137**: For a selected work package, the review UI shall show its brief, its size, the work packages it depends on, the work packages that depend on it, the work packages it refers to for context, and its deliverables.
  - Acceptance criteria:
    - **AC-399** *(deprecated: Replaced by AC-412 and AC-413: briefs are Markdown, so they are shown formatted, not as plain text.)*: Given a work package is selected, when its details are shown, then its brief is shown with its line breaks kept. `TEST-420`.
    - **AC-400**: Given a work package that depends on others and refers to others, when it is selected, then it lists the work packages it depends on, those that depend on it and those it refers to, each by id and name, and choosing one selects it. `TEST-421`.
    - **AC-401**: Given a work package with deliverables of each kind, when it is selected, then each deliverable shows its id, kind, name and description, and tasks and owner actions also show what done means. `TEST-422`.
    - **AC-412**: Given a work package whose brief is Markdown with headings, lists, emphasis, code and links, when it is selected, then its brief is shown formatted as Markdown. `TEST-423`.
    - **AC-413**: Given a brief that contains HTML, when it is shown, then the HTML appears as text and is not run. `TEST-424`.
    - **AC-414**: Given a deliverable added to a work package, or moved into or out of it, when the work package is selected, then its changelog shows that change, and each deliverable's own changes can be shown. `TEST-429`.
    - **AC-462**: Given the work package details have been scrolled down, when another work package is selected, then the details are scrolled back to the top so the start of the selected work package is visible. `TEST-488`.

- **REQ-138**: For each criterion in a criteria deliverable, the review UI shall show the acceptance criterion's id, how it changes, and its text at the starting point and at the target, and let the user open it in the product model view.
  - Acceptance criteria:
    - **AC-402**: Given a criterion whose change is change, when its work package is selected, then it shows the starting and target text with the differences marked. `TEST-425`.
    - **AC-403**: Given a criterion to be added, when its work package is selected, then it shows only the target text; given one to be removed, then it shows the reason it was deprecated. `TEST-426`.
    - **AC-404**: Given a criterion whose starting point is unknown, when its work package is selected, then it says the starting point is unknown. `TEST-427`.
    - **AC-405**: Given a criterion is shown, when the user chooses its id, then the product model view opens with that acceptance criterion selected. `TEST-428`.

- **REQ-139**: The review UI shall show which work packages, deliverables and criteria are out of date, and, for an out-of-date criterion, how its current text differs from its target.
  - Acceptance criteria:
    - **AC-406**: Given an out-of-date criterion, when the work packages view is shown, then the criterion, its deliverable and its work package are each marked out of date, including in the list of work packages. `TEST-430`.
    - **AC-407**: Given an out-of-date criterion, when its work package is selected, then it shows the target text and the current text with the differences marked, or says the criterion has been deprecated since, and it names the update-deliverable-criterion command. `TEST-431`.

- **REQ-140**: In the product model view, an acceptance criterion's details shall show the deliverable and work package it is in, if any.
  - Acceptance criteria:
    - **AC-408**: Given an acceptance criterion in a deliverable, when it is selected in the product model view, then it shows that deliverable and its work package, and choosing either opens the work packages view with that work package selected. `TEST-432`.
    - **AC-409**: Given an acceptance criterion in no deliverable, when it is selected in the product model view, then it says it is not in any deliverable. `TEST-433`.

### FEAT-048 — Review branch delta (implemented)

Shows in the review UI the net product changes on the current branch compared with a base branch, with each changed entity in the context of its parents and labelled with how it changed.
Status reason: AC-465 is built: work packages start collapsed in the delta page's tree (DEL-030 done).


Requirements:

- **REQ-131**: The review UI shall show a page with the net product changes on the current branch since it left main, worked out from the product events in the working folder and the list of event files at the merge-base of the current branch and main, where main means origin/main when it exists and the local main otherwise.
  - Acceptance criteria:
    - **AC-379**: Given a branch with product events that were not on main at the merge-base, when the delta page is opened, then it lists each changed entity under its parents, labelled with how it changed: added, changed, moved, deprecated or status changed. `TEST-471`.
    - **AC-380**: Given a branch with no product events since the merge-base, when the delta page is opened, then it says there are no changes since the branch left main. `TEST-472`.
    - **AC-381**: Given that neither origin/main nor main can be found, when the delta page is opened, then it says so and names the branches it looked for, instead of showing an empty delta. `TEST-473`.
    - **AC-382**: Given the delta page is open, when it shows the delta, then it names the base branch it used and the merge-base commit. `TEST-474`.
    - **AC-383**: Given a branch event whose recorded time is earlier than events already on main at the merge-base, when the delta page is opened, then that event is still counted as a branch change, because branch changes are identified by the event files present at the merge-base and not by time. `TEST-475`.
    - **AC-456**: Given the delta page is open, when a changed entity, work package or deliverable is selected in its tree, then its details are shown beside the tree, as in the product model view or the work packages view. `TEST-482`.
    - **AC-457**: Given the delta page is open, when it shows the delta, then each entity and each work package in its tree that has children can be collapsed and expanded, as in the product model tree. `TEST-483`.
    - **AC-458**: Given the delta page has just opened, when its tree is shown, then each capability is expanded to show its features and each feature is collapsed so its requirements are hidden, as in the product model tree. `TEST-484`.
    - **AC-459**: Given an entity hidden inside a collapsed part of the delta page's tree, when it is selected, for example from the details panel, then the tree expands its ancestors so the selected entity is visible. `TEST-485`.
    - **AC-461**: Given the delta page's details panel has been scrolled down, when another entity or work package is selected, then the panel is scrolled back to the top so the start of the selected item is visible, and for a deliverable it is scrolled to the start of that deliverable. `TEST-487`.
    - **AC-463**: Given an entity or work package is selected on the delta page, when its details are shown, then they show it and what is beneath it, leaving out everything the branch did not add or modify unless it is on the way to something beneath it that the branch did, with each item shown labelled with how it changed. `TEST-489`.
    - **AC-465**: Given the delta page has just opened, when its tree shows work packages, then each work package is collapsed so its deliverables are hidden, and selecting a deliverable, for example from the details panel, expands its work package. `TEST-503`.

- **REQ-132**: For each changed entity, the delta page shall show its name, description or text at the merge-base and on the branch, with the differences marked.
  - Acceptance criteria:
    - **AC-384**: Given an acceptance criterion reworded on the branch, when the delta page is opened, then it shows the text at the merge-base and on the branch, with the differences marked. `TEST-490`.
    - **AC-385**: Given an entity added on the branch, when the delta page is opened, then it shows only the branch version. `TEST-491`.
    - **AC-386**: Given an entity deprecated on the branch, when the delta page is opened, then it shows the reason for deprecation. `TEST-492`.
    - **AC-387**: Given an entity moved on the branch, when the delta page is opened, then it shows its parent at the merge-base and on the branch. `TEST-493`.

- **REQ-133**: The delta page shall show whether the branch reconciles cleanly with main and, for each conflict, the entity, the expected and actual revisions, and the main events that caused the conflict.
  - Acceptance criteria:
    - **AC-388**: Given a branch that reconciles cleanly with main, when the delta page is opened, then it says so. `TEST-494`.
    - **AC-389**: Given a branch event whose expected revision no longer matches main, when the delta page is opened, then it shows the conflict on the affected entity, with the main events that changed it. `TEST-495`.

- **REQ-134**: For each changed acceptance criterion, the delta page shall show the unfinished deliverable it is in, or that it is not planned yet.
  - Acceptance criteria:
    - **AC-390**: Given a changed acceptance criterion in an unfinished deliverable, when the delta page is opened, then it shows that deliverable and its work package. `TEST-496`.
    - **AC-391**: Given a changed acceptance criterion in no unfinished deliverable, when the delta page is opened, then it is marked as not planned, and the page shows how many changed criteria are not planned. `TEST-497`.
    - **AC-464**: Given a changed acceptance criterion delivered, at its current text, in a delivered work package, when the delta page is opened, then it shows that deliverable and work package as having delivered it, and does not count it as not planned. `TEST-498`.

- **REQ-135**: The delta page shall update without being reloaded: the delta when the branch's product events change or the merge-base moves, and the reconciliation result also when main moves.
  - Acceptance criteria:
    - **AC-392**: Given the delta page is open, when a product event is added on the branch, then the page shows the new delta. `TEST-499`.
    - **AC-393**: Given the delta page is open, when the merge-base moves, for example after a rebase onto main, then the page shows the delta since the new merge-base. `TEST-500`.
    - **AC-394**: Given the delta page is open, when main gains events, for example after a fetch, then the page shows the new reconciliation result and the delta is unchanged. `TEST-501`.
    - **AC-395**: Given the delta page is open, when another branch is checked out, then the page shows that branch's delta and reconciliation result. `TEST-502`.

- **REQ-149**: The delta page shall show the work packages and deliverables the branch added, changed, delivered or deprecated, in a section of their own, with each deliverable under its work package and labelled with how it changed.
  - Acceptance criteria:
    - **AC-450**: Given a branch that adds a work package with deliverables, when the delta page is opened, then it shows the work package and its deliverables in a work packages section, each labelled added. `TEST-476`.
    - **AC-451**: Given a branch that changes an existing work package's name, brief, size, dependencies or context, when the delta page is opened, then it shows the work package labelled changed and says which of those changed. `TEST-477`.
    - **AC-452**: Given a branch that changes an existing deliverable's name, description or done-when, or adds, removes, moves or updates its criteria, when the delta page is opened, then it shows the deliverable under its work package labelled changed, and names the criteria added to it or removed from it. `TEST-478`.
    - **AC-453**: Given a branch that sets a deliverable's status, moves it to another work package, or deprecates it, when the delta page is opened, then it shows the deliverable labelled status changed with the new status, moved or deprecated. `TEST-479`.
    - **AC-454**: Given a branch that delivers a work package, when the delta page is opened, then it shows the work package labelled delivered. `TEST-480`.
    - **AC-455**: Given a branch whose only changes are to work packages, when the delta page is opened, then it shows those changes and says the product itself has not changed, rather than that nothing changed. `TEST-481`.

### FEAT-049 — Track delivery of work packages (implemented)

Records when each deliverable is done, with test evidence, and when a whole work package is delivered, which locks it.
Status reason: Every work package delivered (WP-006 to WP-014), and the product owner says the lifecycle performs as expected.


Requirements:

- **REQ-141**: The system shall record each deliverable's status as not started, in progress or done, set with set-deliverable-status.
  - Acceptance criteria:
    - **AC-415**: Given a new deliverable, when the model is rebuilt, then its status is not started. `TEST-434`.
    - **AC-416**: Given a deliverable in a work package that is not delivered, when set-deliverable-status sets it to another status, in either direction, then one event records the new status and any reason given, and the model shows them. `TEST-435`.
    - **AC-417**: Given a deliverable, when it is set to the status it already has, then the command refuses and says nothing would change. `TEST-436`.

- **REQ-142**: A deliverable shall be set to done only when the test results show every test scenario under its criteria passing, and the done event shall record the evidence.
  - Acceptance criteria:
    - **AC-418**: Given a criteria deliverable with a criterion that has no test scenario, when it is set to done, then the command refuses and names the criterion. `TEST-441`.
    - **AC-419** *(deprecated: Done is judged on local runs, not on each platform a scenario counts on; replaced by AC-441.)*: Given a criteria deliverable with a test scenario whose latest result, on a platform it counts on, is not a pass or is stale, when it is set to done, then the command refuses and names each such scenario, platform and result. `TEST-442`.
    - **AC-420**: Given a criteria deliverable whose scenarios have passed only in local runs, when it is set to done, then it is done. `TEST-443`.
    - **AC-421** *(deprecated: Declared platforms do not block done: a passing local run is enough; replaced by AC-442.)*: Given platforms declared in the configuration, and a scenario that has not run on one of them, when the deliverable is set to done, then the command refuses and names that platform. `TEST-444`.
    - **AC-422**: Given a deliverable set to done, when the event is written, then it records the commit, and for a criteria deliverable it also records each run whose results were used, with its source, platform, commit, and whether it had uncommitted changes. `TEST-445`.
    - **AC-423**: Given a task or an owner action, when it is set to done, then it is done without needing any test results. `TEST-437`.
    - **AC-441** *(deprecated: Rewording now invalidates test results explicitly, so done no longer checks staleness; replaced by a criterion that refuses any latest local result that is not a pass.)*: Given a criteria deliverable with a test scenario whose latest local result is not a pass, is stale, or does not exist, when it is set to done, then the command refuses and names each such scenario and its result. `TEST-446`.
    - **AC-442**: Given platforms declared in the configuration, and scenarios that have passed in a local run but have no results from the other declared platforms, when the deliverable is set to done, then it is done. `TEST-447`.
    - **AC-449**: Given a criteria deliverable with a test scenario whose latest local result is not a pass, including one that needs a re-run or has never run, when it is set to done, then the command refuses and names each such scenario and its result. `TEST-455`.

- **REQ-143**: The system shall work out each work package's status from its deliverables that are not deprecated.
  - Acceptance criteria:
    - **AC-424**: Given a work package whose deliverables are all not started, or that has none, when its status is worked out, then it is not started. `TEST-438`.
    - **AC-425**: Given a work package with at least one deliverable in progress or done, but not all done, when its status is worked out, then it is in progress. `TEST-439`.
    - **AC-426**: Given a work package whose deliverables are all done, and that is not delivered, when its status is worked out, then it is done. `TEST-440`.

- **REQ-144**: The system shall let deliver-work-package record that a work package is delivered, which locks it and its deliverables.
  - Acceptance criteria:
    - **AC-427**: Given a work package whose deliverables are all done or deprecated, and whose tests all pass on the same terms as for done, when deliver-work-package is run on any branch, then one event records it as delivered, with the commit and the runs used. `TEST-456`.
    - **AC-428**: Given a work package with a deliverable that is not done, when deliver-work-package is run, then the command refuses and names that deliverable. `TEST-457`.
    - **AC-429**: Given a work package whose tests no longer all pass, when deliver-work-package is run, then the command refuses and names each scenario that is not passing. `TEST-458`.
    - **AC-430**: Given a delivered work package, when a command would change it or its deliverables (status, name, brief, size, its own links, deliverables added, moved in or out, or deprecated, and criteria added, removed, moved or updated), then the command refuses and says the work package is delivered. `TEST-459`, `TEST-460`.
    - **AC-431**: Given a delivered work package, when another work package is made to depend on it or refer to it for context, then the link is added. `TEST-461`.

- **REQ-145**: A criterion shall be in only one unfinished deliverable, where unfinished means neither deprecated nor in a delivered work package.
  - Acceptance criteria:
    - **AC-432**: Given a criterion in a deliverable of a delivered work package, when it is added to a new deliverable, then it is added. `TEST-462`.

- **REQ-146**: The system shall let a deliverable that is no longer wanted be deprecated, with a reason.
  - Acceptance criteria:
    - **AC-433**: Given a deliverable, when deprecate-deliverable is run with a reason, then the deliverable is marked deprecated with that reason, and it stays in its work package, in the model and in its history. `TEST-463`.
    - **AC-434**: Given a deprecated deliverable, when it is changed, moved, given a status, deprecated again, or has criteria added, removed, moved or updated, then the command refuses and says the deliverable is deprecated. `TEST-464`.
    - **AC-435**: Given a criterion in a deprecated deliverable, when it is added to another deliverable, then it is added. `TEST-465`.
    - **AC-436**: Given a deprecated deliverable, when its work package's status and out-of-date state are worked out, then the deprecated deliverable is left out. `TEST-466`.

- **REQ-147**: The system shall show each deliverable's and work package's status and evidence, with a test status worked out from current results alongside, in the model, through MCP and in the review UI.
  - Acceptance criteria:
    - **AC-437**: Given a done or delivered deliverable whose test now fails, when it is shown, then its status and Failed are shown side by side. `TEST-450`.
    - **AC-438**: Given work packages and deliverables in each status, when the model is rebuilt, then each file shows the statuses and the evidence. `TEST-468`.
    - **AC-439**: Given a deliverable or work package, when MCP get_entity is called with its id, then the result includes its status, its evidence and its test status, and list_entities can filter by status. `TEST-469`.
    - **AC-440**: Given work packages in each status, when the work packages view is opened, then the list and the details show each status, a delivered work package is marked as locked, and a deprecated deliverable is shown with its reason and left out of the count of deliverables. `TEST-470`.
    - **AC-443**: Given work packages in each status, when the work packages view is opened, then each row shows the work package's status, how many of its deliverables are done out of how many, and its test status, instead of its size. `TEST-448`.
    - **AC-444**: Given a deliverable, when its work package is selected, then the deliverable shows its status and any reason, and when it is done, its commit and the runs used, each with platform, source, and whether it had uncommitted changes. `TEST-449`.

## CAP-008 — Keep a todo list (delivered)

Lets users note reminders they don't want to forget but aren't ready to work on. Todos are recorded as events in their own event store, separate from the product events, and projected into their own todo list. They never change the product model.
Status reason: Every feature is implemented and WP-023 to WP-029 are delivered.


### FEAT-050 — Record todos (implemented)

Records todos as events in a todo event store, separate from the product events, with commands to add, change, complete, reopen, drop and recover them.
Status reason: Built in WP-023 and WP-024.


Requirements:

- **REQ-150**: The system shall keep todo events in a todo-events folder at the repository root, which the configuration file can move, committed with the branch like product events. It shall never use them when validating, projecting, reconciling or comparing the product model.
  - Acceptance criteria:
    - **AC-466**: Given a repository with todo events, when the product model is rebuilt, then the product model is the same as without them. `TEST-504`.
    - **AC-467**: Given a branch that adds only todo events, when its branch delta is worked out, then it reports no product changes. `TEST-505`.
    - **AC-468**: Given a configuration that sets the todo events folder, when a todo command runs, then it writes its event to that folder. `TEST-506`.

- **REQ-151**: The system shall provide add-todo, which takes a title and an optional Markdown body, allocates the next TODO-nnn id and records the todo as open.
  - Acceptance criteria:
    - **AC-469**: Given a title and a body, when add-todo runs, then one TodoAdded event is written with the next TODO id, and the todo is open. `TEST-507`.
    - **AC-470**: Given an empty title, when add-todo runs, then it refuses and writes no event. `TEST-508`.

- **REQ-152**: The system shall provide change-todo, which changes a todo's title, body or both, or removes its body, and refuses when nothing would change.
  - Acceptance criteria:
    - **AC-471**: Given a todo, when change-todo gives a new title, then one TodoChanged event records only the title. `TEST-509`.
    - **AC-472**: Given a todo with a body, when change-todo removes the body, then the todo has no body. `TEST-510`.
    - **AC-473**: Given values that match the todo's current ones, when change-todo runs, then it refuses and writes no event. `TEST-511`.

- **REQ-153**: The system shall provide complete-todo, which moves a todo from open to done; reopen-todo, from done to open; drop-todo, from open to dropped; and recover-todo, from dropped to open. Each refuses a todo that is not in the status it starts from.
  - Acceptance criteria:
    - **AC-474**: Given an open todo, when complete-todo runs, then the todo is done. `TEST-512`.
    - **AC-475**: Given a done todo, when reopen-todo runs, then the todo is open. `TEST-513`.
    - **AC-476**: Given an open todo, when drop-todo runs, then the todo is dropped. `TEST-514`.
    - **AC-477**: Given a dropped todo, when recover-todo runs, then the todo is open. `TEST-515`.
    - **AC-478**: Given a todo in a status other than the one a status command starts from, when that command runs, then it refuses, says the todo's status, and writes no event. `TEST-516`.

- **REQ-154**: The system shall validate todo events against their schemas and status rules, and check shall include that validation.
  - Acceptance criteria:
    - **AC-479**: Given a todo event that breaks a status rule, when check runs, then it fails and names the event. `TEST-517`.

- **REQ-155**: The system shall provide list-todos, which lists open todos by default and every todo with --all.
  - Acceptance criteria:
    - **AC-480**: Given open, done and dropped todos, when list-todos runs, then only the open ones are listed; with --all, all are listed with their status. `TEST-518`.

### FEAT-051 — Project the todo list (implemented)

Projects todo events into the current todo list and a generated Markdown file.
Status reason: Built in WP-023.


Requirements:

- **REQ-156**: The system shall replay todo events in timestamp order into the current todo list: each todo's id, title, body, status, and when it was added and last changed.
  - Acceptance criteria:
    - **AC-481**: Given todo events, when they are projected twice, then the results are identical. `TEST-519`.

- **REQ-157**: The system shall write a generated TODO.md at the repository root, which the configuration file can move. It shall have a header saying it is generated and not to be edited, then Open, Done and Dropped sections, with each todo as a heading of its id and title followed by its body. Every todo command and rebuild regenerates it, and check fails when the committed file is out of date.
  - Acceptance criteria:
    - **AC-482**: Given open, done and dropped todos, when TODO.md is generated, then each todo is in the section for its status, with its body beneath its heading. `TEST-520`.
    - **AC-483**: Given a TODO.md that does not match the todo events, when check runs, then it fails. `TEST-521`.

### FEAT-052 — Manage todos through MCP (implemented)

Lets AI agents list and manage todos through the review server's MCP endpoint.
Status reason: Built in WP-025.


Requirements:

- **REQ-158**: The MCP server shall offer add_todo, change_todo, complete_todo, reopen_todo, drop_todo and recover_todo, which make the same changes as the commands, with the same checks, and, like the other change tools, are offered only on a loopback address.
  - Acceptance criteria:
    - **AC-484**: Given the MCP server on a loopback address, when add_todo is called, then the same event is written as add-todo would write. `TEST-522`.
    - **AC-485**: Given a call that the command would refuse, when it is made through MCP, then it is refused with the same reason. `TEST-523`.
    - **AC-486**: Given the MCP server on a non-loopback address, when its tools are listed, then no todo change tools are offered. `TEST-524`.

- **REQ-159**: The MCP server shall offer list_todos, which lists open todos by default, or those with a given status.
  - Acceptance criteria:
    - **AC-487**: Given open, done and dropped todos, when list_todos is called, then it returns the open todos, or those with the status it is given. `TEST-525`.

### FEAT-053 — Manage todos in the review UI (implemented)

Shows the todo list in the review UI and lets users add and manage todos there.
Status reason: The Todos tab's tree and editor layout is built in WP-029.


Requirements:

- **REQ-160**: The review UI shall have a Todos panel listing open todos with their bodies rendered as Markdown, with done and dropped todos in separate groups that start collapsed.
  - Acceptance criteria:
    - **AC-488**: Given open, done and dropped todos, when the Todos panel opens, then the open todos are shown and the done and dropped groups are collapsed. `TEST-526`.
    - **AC-489**: Given a todo whose body has Markdown, when it is shown, then the Markdown is rendered. `TEST-527`.
    - **AC-497**: Given todos, when the Todos tab opens, then the left lists each todo's id and title in a tree of Open, Done and Dropped groups, with Open expanded and Done and Dropped collapsed, and selecting a todo shows its full content, with its body rendered, on the right. `TEST-535`.
    - **AC-498**: Given a selected todo whose changes are allowed, when it is shown on the right, then its actions sit on the line of its id and title, aligned with them. `TEST-536`.

- **REQ-161**: The Todos panel shall let users add a todo, and change, complete, reopen, drop or recover one, offering only the actions the todo's status allows. Each action makes the same change as the command, with the same checks, and shows the reason when one is refused.
  - Acceptance criteria:
    - **AC-490**: Given the Todos panel, when a user adds a todo with a title and a body, then the same event is written as add-todo would write, and the todo appears as open. `TEST-528`.
    - **AC-491**: Given an open todo, when it is shown, then it offers change, complete and drop, but not reopen or recover; a done todo offers change and reopen, and a dropped todo offers change and recover. `TEST-529`.
    - **AC-492**: Given a change that the command would refuse, such as an empty title, when it is made in the panel, then the panel shows the reason and no event is written. `TEST-530`.
    - **AC-499**: Given the Todos tab, when the user chooses Add todo on the left, then the right shows an empty editor for a title and a body, and saving it adds the todo and shows it. `TEST-537`.
    - **AC-500**: Given a selected todo, when the user chooses Change, then the right shows the editor with its title and body, and saving it changes the todo. `TEST-538`.

- **REQ-162**: The review server shall accept todo changes only when it is running on a loopback address, and only from its own pages, checked by the Host and Origin headers as for MCP. When it is not on a loopback address, the Todos panel is read-only.
  - Acceptance criteria:
    - **AC-493**: Given the review server on a loopback address, when a request to change a todo comes from another origin, then it is refused and no event is written. `TEST-531`.
    - **AC-494**: Given the review server on a non-loopback address, when the Todos panel opens, then it shows no actions and the server refuses todo changes. `TEST-532`.

- **REQ-163**: The Todos panel shall update without reloading when todo events change, whether the change came from the panel, a command or MCP.
  - Acceptance criteria:
    - **AC-495**: Given an open Todos panel, when add-todo runs on the command line, then the new todo appears without reloading. `TEST-533`.

## CAP-009 — Enable native views of the product model

Enables consumers outside this repository — such as a Pi Roam plugin — to view the product model natively, by exporting the projection view-model contract from the package so they can type against the review server's projection API. The views themselves are specified by each consumer's own product model.

### FEAT-054 — Export the projection contract from the package

Enables a Pi Roam plugin to type against the review server's projection API: the @richardthombs/product-factory package exports the projection view-model types (contract/projectionViewModel) from its built output, so consumers share the server's types instead of mirroring them.

Requirements:

- **REQ-164**: The @richardthombs/product-factory package shall export the projection view-model contract from its built output, so that consumers can type against the review server's projection API without duplicating the type definitions.
  - Acceptance criteria:
    - **AC-501**: Given the package is installed from its packed output, when a consumer imports the projection contract, then it receives the projection view-model types and the package's schema version constant, with no types duplicated in the consumer. `TEST-539`.
    - **AC-502**: Given a consumer builds against the contract, when the review server serves its projection API, then the served document type-checks against the imported contract's projection view-model type. `TEST-541`.
    - **AC-503**: Given the contract's schema version changes incompatibly in a later package version, when a consumer keeps the older contract, then the consumer's own type-check still passes against a document built with the older shape, or the mismatch is reported rather than silently accepted. `TEST-540`.

### FEAT-055 — Show the product model as a Pi Roam page (deprecated)

Enables people to open the product model in Pi Roam as a page of its own, reached from the rail, showing the whole hierarchy — capabilities, features, requirements, acceptance criteria and tests — drawn with Pi Roam's own components from the review server's projection API.
Status reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.

Deprecated reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.


Requirements:

- **REQ-165** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: The plugin shall offer a page, reached from the rail, that draws the whole product hierarchy — capabilities, features, requirements, acceptance criteria and tests — with Pi Roam's own components and styling.
  - Acceptance criteria:
    - **AC-504** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the review server is reachable, when the person opens the page, then it shows the product's capabilities as a tree with features, requirements, acceptance criteria and tests nested beneath, each named by its id and name or text.
    - **AC-505** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the model tree is shown, when a capability or feature carries a status other than active, then its row shows that status, and selecting it reveals the status reason.
    - **AC-506** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given a deprecated entity in the tree, when it is drawn, then it is marked as deprecated and its reason is available where its details show.
    - **AC-507** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the page is drawn, when the projection declares test platforms, then each tree row shows each platform's test status as its own mark, never combining platforms.

### FEAT-056 — Show an entity's details and changelog (deprecated)

Enables people to select any item in the model tree and see its full text, its subtree, its status and test coverage, and a changelog of every event that changed it, newest first.
Status reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.

Deprecated reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.


Requirements:

- **REQ-166** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: When an item in the model tree is selected, the page shall show its complete text, the tree below it, its status and test coverage, and a changelog of every event that changed it, newest first.
  - Acceptance criteria:
    - **AC-508** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given any item selected in the tree, when its details show, then its complete text is shown without truncation, together with the full tree below it.
    - **AC-509** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given a selected item with a history, when its changelog shows, then every event that changed it is listed newest first with its event id, type, time, actor and summary.
    - **AC-510** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given an acceptance criterion with tests, when its details show, then each test shows its description and its latest result per platform, including when a result is stale or invalidated by a rewording.

### FEAT-057 — Keep the Pi Roam view up to date live (deprecated)

Enables the Pi Roam view to follow the review server's projection stream, so events recorded while it is open — by agents or commands — appear without reloading, and a projection the server reports invalid is shown as such.
Status reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.

Deprecated reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.


Requirements:

- **REQ-167** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: The page shall follow the review server's projection stream, so changes recorded while it is open appear without reloading.
  - Acceptance criteria:
    - **AC-511** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the page is open and connected to the projection stream, when a command or agent records an event, then the tree and any open details update without reloading, and the page shows that updates are arriving.
    - **AC-512** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the stream connection drops, when the page notices, then it shows that updates are not arriving and recovers on its own when the server is reachable again, without a reload.
    - **AC-513** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given an update arrives that would make the event stream invalid, when the page receives it, then it keeps showing the last valid model under a notice listing the errors, instead of showing a broken tree.

### FEAT-058 — Connect to the review server with settings (deprecated)

Enables people to set the review server's address in the page's settings, defaulting to http://127.0.0.1:5180, and see a clear not-running state with guidance when the server cannot be reached.
Status reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.

Deprecated reason: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.


Requirements:

- **REQ-168** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: The plugin shall let the person set the review server's address in the page's settings, default it to http://127.0.0.1:5180, and show a clear not-running state with guidance when the server cannot be reached.
  - Acceptance criteria:
    - **AC-514** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the person has not set an address, when the page connects, then it uses http://127.0.0.1:5180 as the review server's address.
    - **AC-515** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the person sets an address in the page's settings, when it is saved, then the page connects to that address without reloading Pi Roam.
    - **AC-516** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the review server is not running or unreachable, when the page loads, then it shows a not-running state that names the address it tried and says how to start the review server, instead of a raw error.
    - **AC-517** *(deprecated: Moved to the pi-product-model repository's own product model: the plugin's behaviour is specified by the repository that provides it.)*: Given the page is showing the not-running state, when the server becomes reachable, then the page connects and shows the model without a reload.
