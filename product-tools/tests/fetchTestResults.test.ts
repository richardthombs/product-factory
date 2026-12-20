import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runFetchTestResults } from "../src/commands/fetchTestResults.js";
import { CONFIG_FILE_NAME } from "../src/config/config.js";
import { startNotificationHub, subscribeToNotifications } from "../src/notifications/hub.js";
import type { Notification } from "../src/notifications/messages.js";
import { createZip } from "./helpers/zip.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function tempRepository(config: unknown): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fetch-results-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, CONFIG_FILE_NAME), JSON.stringify(config), "utf8");
  return root;
}

/** A temporary Git repository with one commit, so it has a current commit. */
async function gitRepository(config: unknown): Promise<{ root: string; commit: string }> {
  const root = await tempRepository(config);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "Initial");
  return { root, commit: git("rev-parse", "HEAD") };
}

/** The content of a finished run file with one passed test. */
function runFile(runId: string, testId = "TEST-001", os = "linux"): string {
  const line = (sequence: number, body: Record<string, unknown>) =>
    JSON.stringify({ schema_version: 1, run_id: runId, sequence, occurred_at: `2026-06-02T09:00:0${sequence}.000Z`, ...body });
  return [
    line(1, { type: "run_started", commit: null, branch: "main", dirty: false, source: "ci", platform: { os, arch: "x64", runtime: "node", runtime_version: "24.0.0" } }),
    line(2, { type: "test_started", test_id: testId }),
    line(3, { type: "test_finished", test_id: testId, status: "passed", duration_ms: 4 }),
    line(4, { type: "run_finished" }),
  ].join("\n") + "\n";
}

async function run(root: string, env: NodeJS.ProcessEnv = {}) {
  const lines: string[] = [];
  const exitCode = await runFetchTestResults([], { cwd: root, env, log: (line) => lines.push(line) });
  return { exitCode, output: lines.join("\n") };
}

function importedFiles(root: string, source: string): string[] {
  const folder = path.join(root, "test-events", "imported", source);
  return existsSync(folder) ? readdirSync(folder).sort() : [];
}

type Recorded = { url: string; headers: http.IncomingHttpHeaders };

/**
 * A fake GitHub API: workflow runs by commit, their artifacts, and artifact
 * downloads that redirect to the archive, as GitHub does.
 */
async function fakeGitHub(options: {
  runs: Array<{ id: number; headSha: string; artifacts: Array<{ id: number; name: string; files: Array<{ name: string; content: string }> }> }>;
  failingArtifactIds?: number[];
  /** A path the API lives under, as on GitHub Enterprise Server's /api/v3. */
  prefix?: string;
}) {
  const prefix = options.prefix ?? "";
  const requests: Recorded[] = [];
  const artifacts = new Map(options.runs.flatMap((workflowRun) => workflowRun.artifacts.map((artifact) => [artifact.id, artifact] as const)));
  const server = http.createServer((request, response) => {
    requests.push({ url: request.url ?? "", headers: request.headers });
    const url = new URL(request.url ?? "/", "http://localhost");
    if (prefix && url.pathname.startsWith(`${prefix}/`)) {
      url.pathname = url.pathname.slice(prefix.length);
    } else if (prefix && !url.pathname.startsWith("/blob/")) {
      response.writeHead(404).end();
      return;
    }
    const json = (body: unknown) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (url.pathname.startsWith("/repos/") && request.headers.authorization !== `Bearer ${TOKEN}`) {
      response.writeHead(401).end();
      return;
    }

    let match: RegExpExecArray | null;
    if ((match = /^\/repos\/owner\/name\/actions\/workflows\/ci\.yml\/runs$/.exec(url.pathname))) {
      const headSha = url.searchParams.get("head_sha");
      json({ workflow_runs: options.runs.filter((workflowRun) => workflowRun.headSha === headSha).map((workflowRun) => ({ id: workflowRun.id, head_sha: workflowRun.headSha })) });
    } else if ((match = /^\/repos\/owner\/name\/actions\/runs\/(\d+)\/artifacts$/.exec(url.pathname))) {
      const workflowRun = options.runs.find((candidate) => candidate.id === Number(match![1]));
      json({
        artifacts: (workflowRun?.artifacts ?? []).map((artifact) => ({
          id: artifact.id,
          name: artifact.name,
          expired: false,
          archive_download_url: `${base}${prefix}/repos/owner/name/actions/artifacts/${artifact.id}/zip`,
        })),
      });
    } else if ((match = /^\/repos\/owner\/name\/actions\/artifacts\/(\d+)\/zip$/.exec(url.pathname))) {
      // As GitHub does: only its own media type is accepted, and the answer is a redirect to the archive.
      if (request.headers.accept !== "application/vnd.github+json") {
        response.writeHead(415).end();
        return;
      }
      if (options.failingArtifactIds?.includes(Number(match[1]))) {
        response.writeHead(500).end();
        return;
      }
      response.writeHead(302, { location: `${base}/blob/${match[1]}` }).end();
    } else if ((match = /^\/blob\/(\d+)$/.exec(url.pathname))) {
      response.writeHead(200, { "content-type": "application/zip" });
      response.end(createZip(artifacts.get(Number(match[1]))?.files ?? []));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { base, requests };
}

const TOKEN = "ghp_DISTINCTIVE_TEST_TOKEN_7f3a9c";

function gitHubSource(apiUrl: string, overrides: Record<string, unknown> = {}) {
  return { name: "github", type: "github-actions", repository: "owner/name", workflow: "ci.yml", artifact: "test-events", tokenVariable: "PF_TEST_TOKEN", apiUrl, ...overrides };
}

describe("fetch-test-results", () => {
  it("says no sources are configured, succeeds and writes nothing [TEST-236]", async () => {
    const root = await tempRepository({ testResults: { platforms: ["linux"] } });
    const { exitCode, output } = await run(root);
    expect(exitCode).toBe(0);
    expect(output).toContain("No test result sources are configured");
    expect(existsSync(path.join(root, "test-events"))).toBe(false);
  });

  it("copies each run once, however often it runs [TEST-237]", async () => {
    const shared = await mkdtemp(path.join(os.tmpdir(), "shared-runs-"));
    cleanups.push(() => rm(shared, { recursive: true, force: true }));
    await writeFile(path.join(shared, "run-a.jsonl"), runFile("run-a"), "utf8");
    await writeFile(path.join(shared, "run-b.jsonl"), runFile("run-b"), "utf8");
    const root = await tempRepository({ testResults: { sources: [{ name: "shared", type: "folder", path: shared }] } });

    const first = await run(root);
    expect(first.exitCode).toBe(0);
    expect(first.output).toContain("imported 2 run(s), 0 already present");
    const second = await run(root);
    expect(second.exitCode).toBe(0);
    expect(second.output).toContain("imported 0 run(s), 2 already present");
    expect(importedFiles(root, "shared")).toEqual(["run-a.jsonl", "run-b.jsonl"]);
    expect(readFileSync(path.join(root, "test-events", "imported", "shared", "run-a.jsonl"), "utf8")).toBe(runFile("run-a"));
  });

  it("still imports from other sources when one fails, names the failure and exits non-zero [TEST-239]", async () => {
    const root = await tempRepository({
      testResults: {
        sources: [
          { name: "present", type: "folder", path: "runs" },
          { name: "missing", type: "folder", path: "no-such-folder" },
        ],
      },
    });
    await mkdir(path.join(root, "runs"));
    await writeFile(path.join(root, "runs", "run-a.jsonl"), runFile("run-a"), "utf8");

    const { exitCode, output } = await run(root);
    expect(exitCode).toBe(1);
    expect(importedFiles(root, "present")).toEqual(["run-a.jsonl"]);
    expect(output).toContain(`- missing (folder): failed. The folder ${path.join(root, "no-such-folder")} does not exist.`);
  });

  it("skips and reports files that are not valid test run files, and imports the rest [TEST-240]", async () => {
    const root = await tempRepository({ testResults: { sources: [{ name: "shared", type: "folder", path: "runs" }] } });
    await mkdir(path.join(root, "runs"));
    await writeFile(path.join(root, "runs", "good.jsonl"), runFile("run-good"), "utf8");
    await writeFile(path.join(root, "runs", "bad-line.jsonl"), runFile("run-bad").replace('"status":"passed"', '"status":"exploded"'), "utf8");
    await writeFile(path.join(root, "runs", "not-json.jsonl"), "this is not JSON\n", "utf8");

    const { exitCode, output } = await run(root);
    expect(exitCode).toBe(0);
    expect(importedFiles(root, "shared")).toEqual(["run-good.jsonl"]);
    expect(output).toMatch(/Skipped .*bad-line\.jsonl: line 3 is not a valid test result event/);
    expect(output).toMatch(/Skipped .*not-json\.jsonl: line 1 is not valid JSON/);
  });

  it("imports every run file in a folder given relative to the repository root [TEST-241]", async () => {
    const root = await tempRepository({ testResults: { sources: [{ name: "downloads", type: "folder", path: "artifacts/test-events" }] } });
    await mkdir(path.join(root, "artifacts", "test-events"), { recursive: true });
    for (const runId of ["run-1", "run-2", "run-3"]) {
      await writeFile(path.join(root, "artifacts", "test-events", `${runId}.jsonl`), runFile(runId), "utf8");
    }

    expect((await run(root)).exitCode).toBe(0);
    expect(importedFiles(root, "downloads")).toEqual(["run-1.jsonl", "run-2.jsonl", "run-3.jsonl"]);
  });

  it("imports the run files in every matching artifact of the workflow's runs for the current commit [TEST-242]", async () => {
    const placeholder = await gitRepository({});
    const github = await fakeGitHub({
      runs: [1, 2].map((id) => ({
        id,
        headSha: placeholder.commit,
        artifacts: [
          { id: id * 10 + 1, name: "test-events-Linux", files: [{ name: `linux-${id}.jsonl`, content: runFile(`linux-${id}`, "TEST-001", "linux") }] },
          { id: id * 10 + 2, name: "test-events-Windows", files: [{ name: `windows-${id}.jsonl`, content: runFile(`windows-${id}`, "TEST-001", "windows") }] },
          { id: id * 10 + 3, name: "coverage", files: [{ name: "ignored.jsonl", content: runFile(`coverage-${id}`) }] },
        ],
      })),
    });
    await writeFile(path.join(placeholder.root, CONFIG_FILE_NAME), JSON.stringify({ testResults: { sources: [gitHubSource(github.base)] } }), "utf8");

    const { exitCode, output } = await run(placeholder.root, { PF_TEST_TOKEN: TOKEN });
    expect(exitCode, output).toBe(0);
    expect(importedFiles(placeholder.root, "github")).toEqual(["linux-1.jsonl", "linux-2.jsonl", "windows-1.jsonl", "windows-2.jsonl"]);
    expect(github.requests.some((request) => request.url.includes(`head_sha=${placeholder.commit}`))).toBe(true);
  });

  it("imports only the artifacts whose names match, never downloading the others [TEST-265]", async () => {
    const { root, commit } = await gitRepository({});
    const github = await fakeGitHub({
      runs: [{
        id: 1,
        headSha: commit,
        artifacts: [
          { id: 11, name: "test-events-Linux", files: [{ name: "linux.jsonl", content: runFile("linux", "TEST-001", "linux") }] },
          { id: 12, name: "test-events-Windows", files: [{ name: "windows.jsonl", content: runFile("windows", "TEST-001", "windows") }] },
          { id: 13, name: "coverage", files: [{ name: "coverage.jsonl", content: runFile("coverage") }] },
          { id: 14, name: "test-eventsextra", files: [{ name: "extra.jsonl", content: runFile("extra") }] },
        ],
      }],
    });
    await writeFile(path.join(root, CONFIG_FILE_NAME), JSON.stringify({ testResults: { sources: [gitHubSource(github.base)] } }), "utf8");

    const { exitCode, output } = await run(root, { PF_TEST_TOKEN: TOKEN });
    expect(exitCode, output).toBe(0);
    expect(importedFiles(root, "github")).toEqual(["linux.jsonl", "windows.jsonl"]);
    const downloads = github.requests.map((request) => request.url).filter((url) => url.endsWith("/zip"));
    expect(downloads.map((url) => /artifacts\/(\d+)\/zip$/.exec(url)?.[1])).toEqual(["11", "12"]);
  });

  it("sends every request to the API address the source names, such as a GitHub Enterprise Server [TEST-266]", async () => {
    const { root, commit } = await gitRepository({});
    const github = await fakeGitHub({
      prefix: "/api/v3",
      runs: [{ id: 1, headSha: commit, artifacts: [{ id: 11, name: "test-events", files: [{ name: "run.jsonl", content: runFile("run") }] }] }],
    });
    const apiUrl = `${github.base}/api/v3/`;
    await writeFile(path.join(root, CONFIG_FILE_NAME), JSON.stringify({ testResults: { sources: [gitHubSource(apiUrl)] } }), "utf8");

    const { exitCode, output } = await run(root, { PF_TEST_TOKEN: TOKEN });
    expect(exitCode, output).toBe(0);
    expect(importedFiles(root, "github")).toEqual(["run.jsonl"]);
    // Listing runs, listing artifacts and downloading all went to the configured address, under its path.
    const urls = github.requests.map((request) => request.url);
    expect(urls.filter((url) => !url.startsWith("/blob/")).every((url) => url.startsWith("/api/v3/repos/owner/name/actions/"))).toBe(true);
    expect(urls.some((url) => url.includes("/workflows/ci.yml/runs"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/runs/1/artifacts?per_page=100"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/artifacts/11/zip"))).toBe(true);
  });

  it("imports nothing and says so when the workflow has no runs for the current commit [TEST-243]", async () => {
    const { root, commit } = await gitRepository({});
    const github = await fakeGitHub({
      runs: [{ id: 1, headSha: "f".repeat(40), artifacts: [{ id: 11, name: "test-events", files: [{ name: "other.jsonl", content: runFile("other") }] }] }],
    });
    await writeFile(path.join(root, CONFIG_FILE_NAME), JSON.stringify({ testResults: { sources: [gitHubSource(github.base)] } }), "utf8");

    const { exitCode, output } = await run(root, { PF_TEST_TOKEN: TOKEN });
    expect(exitCode).toBe(0);
    expect(output).toContain(`No runs of ci.yml were found for the current commit ${commit.slice(0, 7)}.`);
    expect(importedFiles(root, "github")).toEqual([]);
  });

  it("fails the source, naming the token variable, when it is not set, without contacting GitHub [TEST-244]", async () => {
    const { root } = await gitRepository({});
    const github = await fakeGitHub({ runs: [] });
    await writeFile(path.join(root, CONFIG_FILE_NAME), JSON.stringify({ testResults: { sources: [gitHubSource(github.base)] } }), "utf8");

    const { exitCode, output } = await run(root, {});
    expect(exitCode).toBe(1);
    expect(output).toContain("The environment variable PF_TEST_TOKEN is not set");
    expect(github.requests).toEqual([]);
  });

  it("never shows or writes the token, and sends it only in the Authorization header [TEST-245]", async () => {
    const { root, commit } = await gitRepository({});
    const github = await fakeGitHub({
      runs: [{
        id: 1,
        headSha: commit,
        artifacts: [
          { id: 11, name: "test-events-Linux", files: [{ name: "linux.jsonl", content: runFile("linux") }] },
          { id: 12, name: "test-events-Windows", files: [] },
        ],
      }],
      failingArtifactIds: [12],
    });
    await writeFile(
      path.join(root, CONFIG_FILE_NAME),
      JSON.stringify({
        testResults: {
          sources: [
            gitHubSource(github.base, { name: "linux", artifact: "test-events-Linux" }),
            gitHubSource(github.base, { name: "windows", artifact: "test-events-Windows" }),
          ],
        },
      }),
      "utf8",
    );

    const { exitCode, output } = await run(root, { PF_TEST_TOKEN: TOKEN });
    expect(exitCode).toBe(1);
    expect(importedFiles(root, "linux")).toEqual(["linux.jsonl"]);
    expect(output).toContain("GitHub answered 500");
    expect(output).not.toContain(TOKEN);

    const files = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => !path.relative(root, file).startsWith(".git"));
    expect(files.length).toBeGreaterThan(1);
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toContain(TOKEN);
    }

    expect(github.requests.length).toBeGreaterThan(0);
    for (const request of github.requests) {
      expect(request.url).not.toContain(TOKEN);
      const carrying = Object.entries(request.headers).filter(([, value]) => String(value).includes(TOKEN)).map(([name]) => name);
      expect(carrying.every((name) => name === "authorization"), request.url).toBe(true);
    }
  });

  it("notifies the review UI when it imports runs, and not when it imports nothing new [TEST-247]", async () => {
    const root = await tempRepository({ testResults: { sources: [{ name: "shared", type: "folder", path: "runs" }] } });
    await mkdir(path.join(root, "runs"));
    await writeFile(path.join(root, "runs", "run-a.jsonl"), runFile("run-a"), "utf8");
    await writeFile(path.join(root, "runs", "run-b.jsonl"), runFile("run-b"), "utf8");
    const hub = await startNotificationHub(root);
    cleanups.push(() => hub.close());
    const received: Notification[] = [];
    const subscription = await subscribeToNotifications(root, (notification) => received.push(notification));
    cleanups.push(() => subscription.close());
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

    expect((await run(root)).exitCode).toBe(0);
    await settle();
    expect(received).toEqual([{ schema_version: 1, type: "test_runs_imported", repository_root: root, run_ids: ["run-a", "run-b"] }]);

    expect((await run(root)).output).toContain("imported 0 run(s), 2 already present");
    await settle();
    expect(received).toHaveLength(1);
  });
});
