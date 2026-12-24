// SPDX-License-Identifier: GPL-3.0-or-later
import { ConfigError } from "../../../product-tools/src/config/config.js";
import { workspaceAt } from "../../../product-tools/src/config/workspace.js";
import { repositoryRootForEvents } from "../../../product-tools/src/notifications/channel.js";
import { replayEvents } from "../../../product-tools/src/projection/replay.js";
import { createGitFactsCache, loadGitFacts, type GitFactsCache } from "../../../product-tools/src/testResults/gitFacts.js";
import { latestAcceptanceCriterionChanges, projectTestResults } from "../../../product-tools/src/testResults/projectResults.js";
import { createTestEventFileCache, readTestEvents, type TestEventFileCache } from "../../../product-tools/src/testResults/reader.js";
import { createEventFileCache, validateEvents, type EventFileCache } from "../../../product-tools/src/validation/validateEvents.js";
import type { ProjectionResponse } from "../contract/projectionViewModel.js";
import { buildProjectionViewModel } from "./buildProjectionViewModel.js";
import { buildBranchDeltaView } from "./branchDeltaView.js";
import { buildTodoListView } from "./todoListView.js";
import { createMergeBaseDeltaCache, mergeBaseDelta, type MergeBaseDeltaCache } from "../../../product-tools/src/delta/mergeBaseDelta.js";

/**
 * Projects the event store in memory, straight from the event files. The
 * generated product-model/ folder is never read, so the result reflects events
 * that have not yet been rebuilt. Test results are read from test-events/ on
 * every call, so new runs appear on the next request.
 */
/** What a review server keeps between projections, so that unchanged files and Git history are not read again. */
export type ProjectionCaches = {
  eventFiles: EventFileCache;
  testEventFiles: TestEventFileCache;
  git: GitFactsCache;
  delta: MergeBaseDeltaCache;
};

export function createProjectionCaches(): ProjectionCaches {
  return { eventFiles: createEventFileCache(), testEventFiles: createTestEventFileCache(), git: createGitFactsCache(), delta: createMergeBaseDeltaCache() };
}

export type LoadProjectionOptions = {
  /** What was read on earlier loads; a review server keeps one set. */
  caches?: ProjectionCaches;
  /** Called with the arguments of every Git command run, for example to count them. */
  onGitCommand?: (args: string[]) => void;
  /** Called with the path of every event or test result file actually read. */
  onFileRead?: (filePath: string) => void;
};

export async function loadProjection(eventsRoot: string, testEventsDir?: string, options: LoadProjectionOptions = {}): Promise<ProjectionResponse> {
  try {
    const validation = await validateEvents(eventsRoot, { cache: options.caches?.eventFiles, onFileRead: options.onFileRead });
    if (validation.errors.length > 0) {
      return {
        status: "invalid",
        errors: validation.errors.map(({ path: errorPath, message }) => ({ path: errorPath, message })),
      };
    }

    const state = replayEvents(validation.events);
    // Read on every projection, so edits to the configuration apply without a restart.
    const workspace = workspaceAt(repositoryRootForEvents(eventsRoot));
    const repoRoot = workspace.root;
    const config = workspace.config;
    const folder = testEventsDir ?? workspace.testEvents;
    const read = await readTestEvents(folder, { cache: options.caches?.testEventFiles, onFileRead: options.onFileRead });
    // Worked out alongside the Git facts below, in a fixed number of Git commands however many events there are.
    const deltaPromise = mergeBaseDelta(validation.events, eventsRoot, { state, cache: options.caches?.delta, cwd: repoRoot, onGitCommand: options.onGitCommand });
    // Every Git question is asked up front, in a fixed number of commands, without blocking the server.
    const git = await loadGitFacts(
      repoRoot,
      {
        commits: read.events.flatMap(({ event }) => (event.type === "run_started" && event.commit ? [event.commit] : [])),
        paths: latestAcceptanceCriterionChanges(validation.events, repoRoot).values(),
      },
      { onGitCommand: options.onGitCommand, cache: options.caches?.git },
    );
    const branch = git.branch();
    const delta = await deltaPromise;
    const testResults = projectTestResults({
      read,
      state,
      productEvents: validation.events,
      repoRoot,
      git,
      platforms: config.testResults.platforms,
    });
    return {
      status: "ok",
      projection: {
        ...buildProjectionViewModel(state, validation.events, { branch, testResults, testEventsFolder: folder, git }),
        branchDelta: buildBranchDeltaView(delta, state),
        todos: await buildTodoListView(workspace.todoEvents),
      },
    };
  } catch (error) {
    if (error instanceof ConfigError) {
      return { status: "invalid", errors: error.problems.map((message) => ({ path: error.file, message })) };
    }
    return {
      status: "invalid",
      errors: [{ path: eventsRoot, message: error instanceof Error ? error.message : String(error) }],
    };
  }
}
