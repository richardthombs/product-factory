import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";

/** Longest Unix domain socket path accepted; macOS allows 104 bytes, Linux 108. */
export const MAX_SOCKET_PATH_LENGTH = 100;

export type ChannelPlatformOptions = {
  platform?: NodeJS.Platform;
  /** Temporary folder for Unix domain sockets. Defaults to os.tmpdir(). */
  tmpdir?: string;
};

/**
 * The repository root for an event store: the folder containing product-events.
 * Notifications, hubs and subscribers all identify a repository by this folder.
 */
export function repositoryRootForEvents(eventsRoot: string): string {
  return path.dirname(path.resolve(eventsRoot));
}

/**
 * Derives the local IPC channel address for a repository root: a named pipe on
 * Windows and a Unix domain socket elsewhere. The address depends only on the
 * root, so each clone and worktree has its own channel, and every process
 * working in the same folder finds the same one.
 */
export function channelAddress(repositoryRoot: string, options: ChannelPlatformOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const name = `product-factory-${channelHash(repositoryRoot, platform)}`;

  if (platform === "win32") {
    return `\\\\.\\pipe\\${name}`;
  }

  const preferred = path.posix.join(options.tmpdir ?? os.tmpdir(), `${name}.sock`);
  return preferred.length <= MAX_SOCKET_PATH_LENGTH ? preferred : path.posix.join("/tmp", `${name}.sock`);
}

function channelHash(repositoryRoot: string, platform: NodeJS.Platform): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  let normalised = pathApi.resolve(repositoryRoot);
  // Windows paths are case-insensitive, so C:\Repo and c:\repo are the same repository.
  if (platform === "win32") {
    normalised = normalised.toLowerCase();
  }
  return createHash("sha256").update(normalised).digest("hex").slice(0, 16);
}
