import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const vitestEntry = path.join(repoRoot, "node_modules", "vitest", "vitest.mjs");
const reporterModule = path.join(repoRoot, "product-tools", "src", "testResults", "vitestReporter.ts").replaceAll("\\", "/");

/**
 * Writes a minimal vitest project into a temporary repository folder, using
 * the product test reporter, as another repository would. Unless told not to,
 * the folder gets an empty product-events folder so the reporter treats it as
 * the repository root.
 */
export async function writeReporterProject(root: string, testSource: string, options: { markRoot?: boolean } = {}): Promise<void> {
  if (options.markRoot ?? true) {
    await mkdir(path.join(root, "product-events"), { recursive: true });
  }
  await writeFile(
    path.join(root, "vitest.config.ts"),
    [
      `import { ProductTestReporter } from ${JSON.stringify(reporterModule)};`,
      "export default {",
      "  test: {",
      `    root: ${JSON.stringify(root.replaceAll("\\", "/"))},`,
      '    include: ["sample.test.ts"],',
      "    globals: true,",
      "    reporters: [new ProductTestReporter()],",
      "  },",
      "};",
      "",
    ].join("\n"),
    "utf8",
  );
  await writeFile(path.join(root, "sample.test.ts"), testSource, "utf8");
}

export type ReporterProjectRun = { status: number | null; output: string; finishedAt: number };

/**
 * Runs the project's tests in a separate vitest process, without blocking this
 * one. Variables in `extraEnv` are added to its environment.
 */
export function runReporterProject(root: string, extraEnv: NodeJS.ProcessEnv = {}): Promise<ReporterProjectRun> {
  const env = { ...process.env };
  // The reporter must find test-events through the repository root, as it would elsewhere.
  delete env.PRODUCT_TEST_EVENTS_DIR;
  delete env.VITEST;
  delete env.VITEST_POOL_ID;
  delete env.VITEST_WORKER_ID;
  Object.assign(env, extraEnv);

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [vitestEntry, "run", "--config", path.join(root, "vitest.config.ts")], { cwd: root, env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, output, finishedAt: Date.now() }));
  });
}
