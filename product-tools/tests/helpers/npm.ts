import { execFile, execFileSync } from "node:child_process";
import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

/**
 * Runs npm and returns its output. On Windows npm is a .cmd script, which only
 * a shell can run, so each argument is quoted for it.
 */
/**
 * Runs npm without blocking, and returns its output. Use this inside tests for
 * anything slow, such as npm install: a test worker blocked for over a minute
 * cannot answer vitest, which then fails the run with "Timeout calling onTaskUpdate".
 */
export function npmAsync(args: string[], cwd: string): Promise<string> {
  const windows = process.platform === "win32";
  return new Promise((resolve, reject) => {
    execFile(
      windows ? "npm.cmd" : "npm",
      windows ? args.map((arg) => `"${arg}"`) : args,
      { cwd, encoding: "utf8", shell: windows, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout)),
    );
  });
}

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
