import { execFile } from "node:child_process";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
// @ts-expect-error The tarball script is plain JavaScript without type declarations.
import { extractTar } from "../scripts/tarball.mjs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, inject, it } from "vitest";
import { packageInfo } from "../src/util/packageInfo.js";
import { REPO_ROOT, type CliRun } from "./helpers/cli.js";

const execFileAsync = promisify(execFile);
const SLOW = 600_000;
const RELEASE = path.join(REPO_ROOT, "product-tools", "scripts", "release.mjs");
const VERSION = packageInfo().version;
const NEXT = VERSION.replace(/^(\d+\.\d+\.)(\d+).*$/, (_, start: string, patch: string) => `${start}${Number(patch) + 1}`);
const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.splice(0).map((folder) => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await execFileAsync("git", args, { cwd, encoding: "utf8" })).stdout.trim();
}

/** Stands in for the GitHub CLI: CI comes from the state file, and every tag on the remote has a release workflow run. */
const STAND_IN_GH = `import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const state = JSON.parse(readFileSync(process.env.STAND_IN_STATE, "utf8"));
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const releaseRuns = () =>
  execFileSync("git", ["ls-remote", "--tags", state.origin], { encoding: "utf8" }).trim().split("\\n").filter(Boolean).map((line) => {
    const sha = line.split("\\t")[0];
    return { databaseId: parseInt(sha.slice(0, 8), 16), headSha: sha, status: "completed", conclusion: state.releaseConclusion, url: "https://example.com/runs/" + sha.slice(0, 8) };
  });
if (args[0] === "run" && args[1] === "list" && option("--workflow") === "product-model.yml") {
  console.log(JSON.stringify(state.ci ? [{ ...state.ci, url: "https://example.com/ci" }] : []));
} else if (args[0] === "run" && args[1] === "list" && option("--workflow") === "release.yml") {
  console.log(JSON.stringify(releaseRuns()));
} else if (args[0] === "run" && args[1] === "view") {
  const run = releaseRuns().find((candidate) => candidate.databaseId === Number(args[2]));
  const failed = run.conclusion !== "success";
  const jobs = [
    { name: "verify (ubuntu-latest)", conclusion: failed ? "failure" : "success", steps: [{ name: "Check out", conclusion: "success" }, { name: "Rehearse the release", conclusion: failed ? "failure" : "success" }] },
    { name: "publish", conclusion: failed ? "skipped" : "success", steps: [] },
  ];
  console.log(JSON.stringify({ ...run, jobs }));
} else {
  console.error("stand-in gh: unexpected " + args.join(" "));
  process.exit(1);
}
`;

/** Stands in for npm view: a version is published when the state file lists it. */
const STAND_IN_REGISTRY = `import { readFileSync } from "node:fs";
const state = JSON.parse(readFileSync(process.env.STAND_IN_STATE, "utf8"));
const version = process.argv[3].split("@").pop();
if (state.published.includes(version)) console.log(version);
`;

type State = { origin: string; ci: { status: string; conclusion: string } | null; releaseConclusion: string; published: string[] };

/**
 * A repository holding the packed package's files at its version, with that version's
 * compatibility fixture, pushed to a local bare repository standing in for GitHub.
 * Its build script is a quick stand-in, so the release command can run in it.
 */
async function releaseSetup(state: Partial<State> = {}) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "release-version-"));
  tempDirs.push(folder);
  const root = path.join(folder, "work");
  const origin = path.join(folder, "origin.git");
  await execFileAsync("git", ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  extractTar(await readFile(inject("packedPackage")), root);
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  manifest.scripts = { build: "node -e \"console.log('stand-in build ran')\"" };
  await writeFile(path.join(root, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  const lock = { name: manifest.name, version: VERSION, lockfileVersion: 3, requires: true, packages: { "": { name: manifest.name, version: VERSION } } };
  await writeFile(path.join(root, "package-lock.json"), `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  await writeFile(path.join(root, ".gitignore"), "node_modules/\n", "utf8");
  const fixture = path.join(root, "compatibility-fixtures", VERSION, "product-events");
  await execFileAsync("node", ["-e", `require("fs").mkdirSync(${JSON.stringify(fixture)}, { recursive: true })`]);
  await writeFile(path.join(fixture, "EVT-20260101-0001-product-created.yaml"), "id: EVT-20260101-0001\n", "utf8");
  await git(root, "init", "--quiet", "--initial-branch=main");
  for (const [key, value] of [["user.name", "Release test"], ["user.email", "release@example.com"], ["core.autocrlf", "false"], ["core.hooksPath", ".no-hooks"]]) {
    await git(root, "config", key, value);
  }
  await git(root, "add", "-A");
  await git(root, "commit", "--quiet", "-m", `Release ${VERSION}`);
  await git(root, "remote", "add", "origin", origin);
  await git(root, "push", "--quiet", "-u", "origin", "main");

  const stateFile = path.join(folder, "state.json");
  const setState = async (change: Partial<State>) => {
    const current = JSON.parse(await readFile(stateFile, "utf8").catch(() => "{}"));
    await writeFile(stateFile, JSON.stringify({ ...current, ...change }), "utf8");
  };
  await setState({ origin, ci: { status: "completed", conclusion: "success" }, releaseConclusion: "success", published: [VERSION], ...state });
  await writeFile(path.join(folder, "gh.mjs"), STAND_IN_GH, "utf8");
  await writeFile(path.join(folder, "registry.mjs"), STAND_IN_REGISTRY, "utf8");
  const env = {
    ...process.env,
    STAND_IN_STATE: stateFile,
    PRODUCT_FACTORY_RELEASE_GH: path.join(folder, "gh.mjs"),
    PRODUCT_FACTORY_RELEASE_REGISTRY: path.join(folder, "registry.mjs"),
    PRODUCT_FACTORY_RELEASE_POLL_MS: "20",
  };
  const release = (version: string): Promise<CliRun> =>
    new Promise((resolve) => {
      execFile(process.execPath, [RELEASE, "run", version], { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
        resolve({ code: error ? Number((error as { code?: number }).code ?? 1) || 1 : 0, stdout, stderr }),
      );
    });
  return { root, origin, release, setState };
}

/** Everything a release could change: files, commits and tags, locally and on the remote. */
async function snapshot(root: string, origin: string) {
  return {
    head: await git(root, "rev-parse", "HEAD"),
    status: await git(root, "status", "--porcelain"),
    tags: await git(root, "tag", "--list"),
    remoteMain: await git(origin, "rev-parse", "main"),
    remoteTags: await git(origin, "tag", "--list"),
    packageJson: await readFile(path.join(root, "package.json"), "utf8"),
  };
}

const lastLine = (text: string) => text.trimEnd().split(/\r?\n/).at(-1);

describe("releasing a version with one command", () => {
  it(
    "names each failed check and changes no files, commits or tags [TEST-345]",
    async () => {
      const { root, origin, release, setState } = await releaseSetup();
      const before = await snapshot(root, origin);
      const refuses = async (version: string, message: string) => {
        const run = await release(version);
        expect(run.code, run.stdout).not.toBe(0);
        expect(run.stderr).toContain(message);
        expect(run.stderr).toContain("Nothing was changed.");
        expect(run.stdout).not.toContain("release: set the version");
      };

      await git(root, "checkout", "--quiet", "-b", "side");
      await refuses(NEXT, "The checkout is on side, not main.");
      await git(root, "checkout", "--quiet", "main");
      await git(root, "branch", "--quiet", "-D", "side");

      await writeFile(path.join(root, "stray.txt"), "not committed\n", "utf8");
      await refuses(NEXT, "The checkout has uncommitted changes.");
      await rm(path.join(root, "stray.txt"));
      expect(await snapshot(root, origin)).toEqual(before);

      await git(root, "commit", "--quiet", "--allow-empty", "-m", "Not pushed");
      await refuses(NEXT, "The checkout differs from origin/main.");
      await git(root, "reset", "--hard", "--quiet", "origin/main");
      expect(await snapshot(root, origin)).toEqual(before);

      await refuses("0.0.1", `0.0.1 is not higher than ${VERSION}, the version in package.json.`);
      await refuses(VERSION, `npm already has @richardthombs/product-factory@${VERSION}.`);
      await setState({ published: [VERSION, NEXT] });
      await refuses(NEXT, `npm already has @richardthombs/product-factory@${NEXT}.`);
      await setState({ published: [VERSION], ci: { status: "completed", conclusion: "failure" } });
      await refuses(NEXT, "CI did not pass for");
      await setState({ ci: null });
      await refuses(NEXT, "found no CI run on main");
      await refuses("1.2", "'1.2' is not a version");

      expect(await snapshot(root, origin)).toEqual(before);
    },
    SLOW,
  );

  it(
    "commits the version and its compatibility fixture to main, tags that commit on the remote, and reports the release published [TEST-346]",
    async () => {
      const { root, origin, release } = await releaseSetup();
      const start = await git(root, "rev-parse", "HEAD");
      const run = await release(NEXT);
      expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
      expect(lastLine(run.stdout)).toBe(`Published ${NEXT} to npm as @richardthombs/product-factory.`);

      const released = await git(origin, "rev-parse", "main");
      expect(await git(origin, "rev-parse", `${released}^`)).toBe(start);
      expect(await git(origin, "log", "-1", "--format=%s", "main")).toBe(`Release ${NEXT}`);
      const changed = (await git(origin, "diff", "--name-only", start, released)).split("\n");
      expect(changed).toContain("package.json");
      expect(changed).toContain("package-lock.json");
      expect(changed.filter((file) => !file.startsWith(`compatibility-fixtures/${NEXT}/product-events/`))).toEqual(["package-lock.json", "package.json"]);
      expect(changed.filter((file) => file.endsWith(".yaml")).length).toBeGreaterThan(10);
      expect(JSON.parse(await git(origin, "show", `${released}:package.json`)).version).toBe(NEXT);
      const lock = JSON.parse(await git(origin, "show", `${released}:package-lock.json`));
      expect([lock.version, lock.packages[""].version]).toEqual([NEXT, NEXT]);
      expect(await git(origin, "rev-parse", `v${NEXT}^{commit}`)).toBe(released);
      expect(await git(root, "rev-parse", "HEAD")).toBe(released);
    },
    SLOW,
  );

  it(
    "creates no tag when the push to main fails [TEST-347]",
    async () => {
      const { root, origin, release } = await releaseSetup();
      const hook = path.join(origin, "hooks", "pre-receive");
      await writeFile(hook, "#!/bin/sh\necho 'main is closed for this test' >&2\nexit 1\n", "utf8");
      await chmod(hook, 0o755);
      const before = await snapshot(root, origin);
      const run = await release(NEXT);
      expect(run.code, run.stdout).not.toBe(0);
      expect(run.stderr).toContain("Pushing main failed, so no tag was created and nothing was published; main is back as it was.");
      expect(await git(root, "tag", "--list")).toBe("");
      expect(await git(origin, "tag", "--list")).toBe("");
      expect(await snapshot(root, origin)).toEqual(before);
    },
    SLOW,
  );

  it(
    "reports a failed release workflow step with its link, then resumes after a fix: rewrites the fixture, moves the tag and reports it published, but never moves a published version's tag [TEST-348] [TEST-349]",
    async () => {
      const { root, origin, release, setState } = await releaseSetup({ releaseConclusion: "failure" });
      const failed = await release(NEXT);
      expect(failed.code).not.toBe(0);
      expect(failed.stderr).toContain(`Release ${NEXT} was not published: the release workflow failed at verify (ubuntu-latest): Rehearse the release. See https://example.com/runs/`);
      const firstTagged = await git(origin, "rev-parse", `v${NEXT}^{commit}`);
      expect(await git(origin, "rev-parse", "main")).toBe(firstTagged);

      // The fix changes what the package writes into its events.
      const writer = path.join(root, "dist", "product-tools", "src", "commands", "createCapability.js");
      const code = await readFile(writer, "utf8");
      expect(code).toContain("YAML.stringify(event)");
      await writeFile(writer, code.replace("YAML.stringify(event)", 'YAML.stringify(event) + "# written after the fix\\n"'), "utf8");
      await git(root, "commit", "--quiet", "-am", "Fix the release");
      await git(root, "push", "--quiet", "origin", "main");
      await setState({ releaseConclusion: "success" });

      const resumed = await release(NEXT);
      expect(resumed.code, `${resumed.stdout}\n${resumed.stderr}`).toBe(0);
      expect(resumed.stdout).toContain(`release: moving the tag v${NEXT}, because npm does not have ${NEXT}`);
      expect(lastLine(resumed.stdout)).toBe(`Published ${NEXT} to npm as @richardthombs/product-factory.`);
      const head = await git(origin, "rev-parse", "main");
      expect(await git(origin, "log", "-1", "--format=%s", "main")).toBe(`Update the ${NEXT} compatibility fixture`);
      expect(head).not.toBe(firstTagged);
      expect(await git(origin, "rev-parse", `v${NEXT}^{commit}`)).toBe(head);
      expect(await git(root, "rev-parse", `v${NEXT}^{commit}`)).toBe(head);
      const events = path.join(root, "compatibility-fixtures", NEXT, "product-events");
      const capabilityEvents = (await readdir(events, { recursive: true })).filter((file) => String(file).endsWith("capability-added.yaml"));
      expect(capabilityEvents.length).toBeGreaterThan(0);
      for (const file of capabilityEvents) {
        expect(await readFile(path.join(events, String(file)), "utf8")).toContain("# written after the fix");
      }

      await setState({ published: [VERSION, NEXT] });
      const before = await snapshot(root, origin);
      const refused = await release(NEXT);
      expect(refused.code).not.toBe(0);
      expect(refused.stderr).toContain(`npm already has @richardthombs/product-factory@${NEXT}.`);
      expect(await snapshot(root, origin)).toEqual(before);
    },
    SLOW,
  );
});
