// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { CONFIG_FILE_NAME } from "../../../product-tools/src/config/config.js";
import { workspaceAt } from "../../../product-tools/src/config/workspace.js";
import { repositoryRootForEvents } from "../../../product-tools/src/notifications/channel.js";
import type { ProjectionResponse } from "../contract/projectionViewModel.js";
import { buildEntityIndex, type EntityIndex } from "./mcp/entityIndex.js";
import { createProjectionCaches, loadProjection } from "./loadProjection.js";

const execFileAsync = promisify(execFile);

/** The projection as last built, with an index of its entities when it is valid. */
export type ProjectionSnapshot = {
  response: ProjectionResponse;
  /** Undefined when the event store is invalid. */
  index: EntityIndex | undefined;
};

export type ProjectionStoreOptions = {
  eventsRoot: string;
  /** Test result folder; defaults to the configured one, worked out on every build. */
  testEventsDir?: string;
  /** Watch the event and test result folders for changes made in place. Defaults to true. */
  watch?: boolean;
  /** Called each time the projection is rebuilt. */
  onBuild?: () => void;
  /** Called with the path of every event or test result file read. */
  onFileRead?: (filePath: string) => void;
};

export type ProjectionStore = {
  /** The projection, brought up to date first if anything it was built from has changed. */
  current(): Promise<ProjectionSnapshot>;
  /** Marks the projection out of date, for example when a notification says events were appended. */
  invalidate(): void;
  close(): void;
};

/**
 * Keeps one projection in memory, shared by the review UI and MCP, and rebuilds
 * it only when something it was built from has changed.
 *
 * Before every answer it checks, cheaply, whether anything changed:
 * - the timestamps of the event and test result folders and the folders inside
 *   them, which change whenever a file in them is added, removed or replaced,
 *   as Git does when switching branch;
 * - the configuration file, and Git's HEAD and the branch it points to;
 * - whether a folder watcher reported a real change, which catches files
 *   edited in place, or a notification marked it out of date.
 * Checking folders rather than every file keeps this to a few milliseconds.
 * A rebuild re-reads only the files whose size or timestamps changed.
 */
export function createProjectionStore(options: ProjectionStoreOptions): ProjectionStore {
  const eventsRoot = path.resolve(options.eventsRoot);
  const repoRoot = repositoryRootForEvents(eventsRoot);
  const caches = createProjectionCaches();
  const watchers = new Map<string, FSWatcher>();
  let testEventsFolder = options.testEventsDir ? path.resolve(options.testEventsDir) : configuredTestEvents();
  let snapshot: ProjectionSnapshot | undefined;
  let lastSignature: string | undefined;
  let dirty = true;
  let building: Promise<ProjectionSnapshot> | undefined;
  let gitFolders: Promise<{ gitDir: string; commonDir: string } | null> | undefined;
  let closed = false;
  // Checks of files a watcher reported as changed; a query waits for them before deciding whether to rebuild.
  const pendingChecks = new Set<Promise<void>>();

  /**
   * A watcher reports a file as changed even when it was only read, since
   * reading can update its last-access time. Such a report is ignored when the
   * file's size and timestamps still match what was read, or when it is a folder,
   * whose added and removed files the signature catches. Anything else, including
   * a file added, removed or renamed, makes the projection out of date.
   */
  function onWatcherEvent(folder: string, eventType: string, filename: string | null): void {
    if (eventType !== "change" || !filename) {
      dirty = true;
      return;
    }
    const file = path.join(folder, filename);
    const check = (async () => {
      // A build reports the files it reads; compare with what it recorded once it has finished.
      await building?.catch(() => undefined);
      const known = caches.eventFiles.get(file)?.signature ?? caches.testEventFiles.get(file)?.signature;
      try {
        const info = await stat(file);
        if (info.isDirectory() || `${info.size}:${info.mtimeMs}:${info.ctimeMs}` === known) {
          return;
        }
      } catch {
        // Gone since the report: it changed.
      }
      dirty = true;
    })();
    pendingChecks.add(check);
    void check.finally(() => pendingChecks.delete(check));
  }

  function configuredTestEvents(): string | undefined {
    try {
      return workspaceAt(repoRoot).testEvents;
    } catch {
      // An invalid configuration is reported by the projection itself.
      return undefined;
    }
  }

  function watchedFolders(): string[] {
    return [eventsRoot, ...(testEventsFolder ? [testEventsFolder] : [])];
  }

  /** Watches each folder that exists and is not yet watched. A folder that does not exist yet is caught by the signature. */
  async function ensureWatchers(): Promise<void> {
    if (options.watch === false || closed) {
      return;
    }
    const wanted = new Set(watchedFolders());
    for (const [folder, watcher] of watchers) {
      if (!wanted.has(folder)) {
        watcher.close();
        watchers.delete(folder);
      }
    }
    for (const folder of wanted) {
      if (watchers.has(folder) || !(await isFolder(folder))) {
        continue;
      }
      try {
        const watcher = watch(folder, { recursive: true }, (eventType, filename) => onWatcherEvent(folder, eventType, filename));
        watcher.on("error", () => {
          // Try again on the next check; meanwhile treat everything as changed.
          watcher.close();
          watchers.delete(folder);
          dirty = true;
        });
        watchers.set(folder, watcher);
      } catch {
        // Watching is not possible here; the signature still catches added, removed and replaced files.
      }
    }
  }

  function findGitFolders(): Promise<{ gitDir: string; commonDir: string } | null> {
    gitFolders ??= execFileAsync("git", ["rev-parse", "--absolute-git-dir", "--git-common-dir"], { cwd: repoRoot })
      .then(({ stdout }) => {
        const [gitDir, commonDir] = stdout.trim().split(/\r?\n/);
        return gitDir && commonDir ? { gitDir, commonDir: path.resolve(repoRoot, commonDir) } : null;
      })
      .catch(() => null);
    return gitFolders;
  }

  /** What HEAD points to, and when the branch it names last moved, read from Git's files without running Git. */
  async function gitSignature(): Promise<string> {
    const folders = await findGitFolders();
    if (!folders) {
      return "no-git";
    }
    const head = (await readFile(path.join(folders.gitDir, "HEAD"), "utf8").catch(() => "")).trim();
    const parts = [head, await statSignature(path.join(folders.commonDir, "packed-refs"))];
    if (head.startsWith("ref: ")) {
      parts.push(await statSignature(path.join(folders.commonDir, head.slice("ref: ".length))));
    }
    return parts.join("|");
  }

  async function signature(): Promise<string> {
    const parts = await Promise.all([
      ...watchedFolders().map((folder) => folderTreeSignature(folder)),
      statSignature(path.join(repoRoot, CONFIG_FILE_NAME)),
      gitSignature(),
    ]);
    return parts.join("\n");
  }

  async function build(): Promise<ProjectionSnapshot> {
    options.onBuild?.();
    // Read on every build, so a change to the configured folder applies without a restart.
    if (!options.testEventsDir) {
      testEventsFolder = configuredTestEvents() ?? testEventsFolder;
    }
    const response = await loadProjection(eventsRoot, options.testEventsDir, { caches, onFileRead: options.onFileRead });
    const built = { response, index: response.status === "ok" ? buildEntityIndex(response.projection) : undefined };
    snapshot = built;
    // The test result folder may have changed with the configuration.
    await ensureWatchers();
    return built;
  }

  return {
    async current() {
      for (;;) {
        if (building) {
          await building.catch(() => undefined);
          continue;
        }
        await ensureWatchers();
        await Promise.all(pendingChecks);
        const now = await signature();
        if (building) {
          continue;
        }
        if (snapshot && !dirty && now === lastSignature) {
          return snapshot;
        }
        // Changes seen while building mark it out of date again, so they are never lost.
        dirty = false;
        lastSignature = now;
        building = build()
          .catch((error: unknown) => {
            dirty = true;
            throw error;
          })
          .finally(() => {
            building = undefined;
          });
        return building;
      }
    },
    invalidate() {
      dirty = true;
    },
    close() {
      closed = true;
      for (const watcher of watchers.values()) {
        watcher.close();
      }
      watchers.clear();
    },
  };
}

async function isFolder(folder: string): Promise<boolean> {
  try {
    return (await stat(folder)).isDirectory();
  } catch {
    return false;
  }
}

async function statSignature(file: string): Promise<string> {
  try {
    const info = await stat(file);
    return `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
  } catch {
    return "missing";
  }
}

/** The timestamps of a folder and of every folder inside it, in a fixed order. Files are not checked. */
async function folderTreeSignature(root: string): Promise<string> {
  const parts: string[] = [];
  const visit = async (folder: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      parts.push(`${folder}:missing`);
      return;
    }
    parts.push(`${folder}:${await statSignature(folder)}`);
    const children = entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(folder, entry.name)).sort();
    for (const child of children) {
      await visit(child);
    }
  };
  await visit(root);
  return parts.join("\n");
}
