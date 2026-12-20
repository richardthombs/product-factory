import { execFileSync } from "node:child_process";
import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

/**
 * Runs npm and returns its output. On Windows npm is a .cmd script, which only
 * a shell can run, so each argument is quoted for it.
 */
export function npm(args: string[], cwd: string): string {
  const windows = process.platform === "win32";
  return execFileSync(windows ? "npm.cmd" : "npm", windows ? args.map((arg) => `"${arg}"`) : args, {
    cwd,
    encoding: "utf8",
    shell: windows,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}
