import { execFile, spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
// An absolute loader, so commands can run from folders outside this repository.
const TSX_LOADER = pathToFileURL(path.join(REPO_ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href;

export type CliRun = { code: number; stdout: string; stderr: string };

/** The environment for a command run as another repository would run it, without this test run's settings. */
export function cleanEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.PRODUCT_TEST_EVENTS_DIR;
  delete env.VITEST;
  delete env.VITEST_POOL_ID;
  delete env.VITEST_WORKER_ID;
  return { ...env, ...extra };
}

/** Runs one of this repository's CLI scripts, such as "product-tools/src/cli/rebuild.ts", from a folder, without blocking. */
export function runCli(script: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = cleanEnv()): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ["--import", TSX_LOADER, path.join(REPO_ROOT, script), ...args], { cwd, env, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        reject(error);
        return;
      }
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
    });
  });
}

/**
 * Runs one of this repository's CLI scripts with standard input: the given text,
 * after which input ends, or, with keepInputOpen, an input that stays open and is
 * never written to. Fails if the command has not finished within timeoutMs.
 */
export function runCliWithInput(
  script: string,
  args: string[],
  cwd: string,
  options: { input?: string; keepInputOpen?: boolean; timeoutMs?: number } = {},
): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", TSX_LOADER, path.join(REPO_ROOT, script), ...args], { cwd, env: cleanEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.stdin.on("error", () => undefined);
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${script} did not finish within ${options.timeoutMs ?? 60_000} ms\n${stdout}\n${stderr}`));
    }, options.timeoutMs ?? 60_000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      child.stdin.destroy();
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (options.input !== undefined) {
      child.stdin.write(options.input);
    }
    if (!options.keepInputOpen) {
      child.stdin.end();
    }
  });
}

/** Runs a product-tools command by name, such as "create-capability". */
export function runTool(command: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<CliRun> {
  return runCli(`product-tools/src/cli/${command}.ts`, args, cwd, env);
}

/** Starts the review UI command in a folder on a free port; resolves once it prints its address. */
export function startReviewCli(cwd: string, env: NodeJS.ProcessEnv = cleanEnv()): Promise<{ url: string; stop: () => Promise<void> }> {
  const child = spawn(process.execPath, ["--import", TSX_LOADER, path.join(REPO_ROOT, "product-ui", "src", "server", "cli.ts"), "--port", "0"], { cwd, env });
  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      child.once("exit", () => resolve());
      child.kill();
    });
  return new Promise((resolve, reject) => {
    let output = "";
    const onData = (chunk: Buffer) => {
      output += String(chunk);
      const match = /running at (http:\/\/\S+)/.exec(output);
      if (match) {
        child.stdout.off("data", onData);
        resolve({ url: match[1], stop });
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.once("exit", (code) => reject(new Error(`The review UI stopped with code ${code}:\n${output}`)));
  });
}

/** Every file under a folder, except .git, with its content, keyed by its path relative to the folder with forward slashes. */
export async function snapshotFiles(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (folder: string) => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== ".git") {
          await visit(full);
        }
      } else {
        files.set(path.relative(root, full).replaceAll("\\", "/"), await readFile(full, "utf8"));
      }
    }
  };
  await visit(root);
  return files;
}
