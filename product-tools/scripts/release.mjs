// SPDX-License-Identifier: GPL-3.0-or-later
// The release workflow's steps that can be tested without GitHub Actions.
//
//   node product-tools/scripts/release.mjs check --tag v1.2.3
//     The tag names package.json's version, the tagged commit is on main, and
//     compatibility-fixtures/ holds a fixture written by that version.
//   node product-tools/scripts/release.mjs smoke-test --package <packed .tgz>
//     Installs the package into a new temporary Git repository and uses it end to end.
//   node product-tools/scripts/release.mjs publish --tag v1.2.3 --package <packed .tgz> [--dry-run]
//     Repeats the checks, then publishes that packed package to npm, with provenance
//     when run by GitHub Actions. With --dry-run it only says what it would publish.
//   node product-tools/scripts/release.mjs run --tag v1.2.3 [--dry-run] [--keep-package <folder>]
//     The whole release, as npm run release: the checks, tests, build, pack, smoke
//     test and publish, in that order, stopping at the first that fails. The same on
//     Linux, Windows and macOS. --keep-package keeps the packed package in a folder.
//   node product-tools/scripts/release.mjs run --rehearse [--keep-package <folder>]
//     Rehearses the release of this checkout before it is tagged: checks the version's
//     compatibility fixture, then the tests, build, pack and smoke test, with no publish step.
//   node product-tools/scripts/release.mjs run <x.y.z>
//     Releases a version, as npm run release -- <x.y.z>: checks the repository, sets the
//     version, writes its compatibility fixture, commits and pushes main, tags and pushes
//     the tag, then watches the release workflow and says whether it published. Run it
//     again for the same version after a failure. Needs the GitHub CLI, gh, signed in.
//
// Each exits non-zero, publishing nothing, if anything fails. Run from the repository.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readTarFile } from "./tarball.mjs";

const PACKAGE_NAME = "@richardthombs/product-factory";
const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const CI_WORKFLOW = "product-model.yml";
const RELEASE_WORKFLOW = "release.yml";
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

class ReleaseError extends Error {}

function option(args, name) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args);
  } catch {
    return undefined;
  }
}

/** Runs npm with arguments; on Windows npm is a .cmd script, which only a shell can run. */
function npm(args, cwd, stdio = ["ignore", "pipe", "pipe"]) {
  const windows = process.platform === "win32";
  return windows
    ? execFileSync(`npm ${args.map((arg) => `"${arg}"`).join(" ")}`, { cwd, encoding: "utf8", shell: true, stdio })
    : execFileSync("npm", args, { cwd, encoding: "utf8", stdio });
}

/** Checks that compatibility-fixtures/ holds a fixture written by a version. */
function checkFixture(root, version) {
  const fixture = path.join(root, "compatibility-fixtures", version, "product-events");
  if (!existsSync(fixture) || !readdirSync(fixture, { recursive: true }).some((file) => String(file).endsWith(".yaml"))) {
    throw new ReleaseError(
      `compatibility-fixtures/${version}/ has no product events. Write it with npm run write-compatibility-fixture -- --package <the packed ${version} package>, ` +
        "commit it, and tag that commit. Nothing was published.",
    );
  }
}

/** Checks a release tag; returns the version it names. */
export function checkRelease(root, tag) {
  const match = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag ?? "");
  if (!match) {
    throw new ReleaseError(`'${tag ?? ""}' is not a release tag; release tags look like v1.2.3.`);
  }
  const version = match[1];
  const packageVersion = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
  if (packageVersion !== version) {
    throw new ReleaseError(`The tag ${tag} does not match the version in package.json, ${packageVersion}. Nothing was published.`);
  }

  const commit = tryGit(root, ["rev-parse", "--verify", "--quiet", `${tag}^{commit}`]);
  if (!commit) {
    throw new ReleaseError(`The tag ${tag} does not exist in this repository. Nothing was published.`);
  }
  const main = ["refs/remotes/origin/main", "refs/heads/main"].find((ref) => tryGit(root, ["rev-parse", "--verify", "--quiet", ref]) !== undefined);
  if (!main) {
    throw new ReleaseError("There is no main branch to check the tag against. Nothing was published.");
  }
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", commit, main], { cwd: root, stdio: "ignore" });
  } catch {
    throw new ReleaseError(`The tag ${tag} is on a commit that is not on main, so it is not released. Nothing was published.`);
  }

  checkFixture(root, version);
  return version;
}

/** The checks a rehearsal can make without a tag; returns the version in package.json. */
export function checkRehearsal(root) {
  const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
  checkFixture(root, version);
  return version;
}

/** The version recorded in a packed package. */
function packedVersion(tarball) {
  const manifest = readTarFile(readFileSync(tarball), "package/package.json");
  if (manifest === undefined) {
    throw new ReleaseError(`${path.basename(tarball)} is not a packed npm package: it has no package/package.json. Nothing was published.`);
  }
  return JSON.parse(manifest).version;
}

export function publish(root, tag, tarball, dryRun) {
  const version = checkRelease(root, tag);
  if (!tarball || !existsSync(tarball)) {
    throw new ReleaseError(`Give the packed package to publish with --package. Nothing was published.`);
  }
  const packed = packedVersion(tarball);
  if (packed !== version) {
    throw new ReleaseError(`The packed package ${path.basename(tarball)} is version ${packed}, not ${version}. Nothing was published.`);
  }
  // npm can only state where a package was built when it is built by a CI system it trusts.
  const provenance = process.env.GITHUB_ACTIONS === "true" ? ["--provenance"] : [];
  const args = ["publish", path.resolve(tarball), ...provenance, "--access", "public"];
  if (dryRun) {
    console.log(`Dry run: would publish ${PACKAGE_NAME}@${version} from ${path.basename(tarball)} with npm ${args.join(" ")}`);
    return;
  }
  npm(args, root, "inherit");
  console.log(`Published ${PACKAGE_NAME}@${version}.`);
}

/** Installs a packed package into a new temporary Git repository and uses it end to end. */
export async function smokeTest(tarball) {
  if (!tarball || !existsSync(tarball)) {
    throw new ReleaseError("Give the packed package with --package.");
  }
  const work = mkdtempSync(path.join(os.tmpdir(), "release-smoke-test-"));
  const step = (name) => console.log(`smoke test: ${name}`);
  try {
    execFileSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: work, stdio: "ignore" });
    writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "smoke-test", private: true }), "utf8");
    npm(["install", "--no-audit", "--no-fund", "--prefer-offline", path.resolve(tarball)], work);
    step("installed the package into a new Git repository");
    const bin = path.join(work, "node_modules", ...PACKAGE_NAME.split("/"), "bin", "product-factory.js");
    const run = (args) => {
      try {
        return execFileSync(process.execPath, [bin, ...args], { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) {
        throw new ReleaseError(`product-factory ${args[0]} failed:\n${error.stdout ?? ""}${error.stderr ?? ""}`);
      }
    };

    run(["init", "--name", "Smoke test product", "--description", "Checks the packed package before it is published."]);
    step("init recorded a product");
    run(["create-capability", "--name", "Plan work", "--description", "Plans the work to be done."]);
    step("recorded a capability");
    run(["rebuild"]);
    if (!existsSync(path.join(work, "product-model", "product.yaml"))) {
      throw new ReleaseError("rebuild did not write product-model/product.yaml.");
    }
    step("rebuilt the product model");
    run(["test-results"]);
    step("ran test-results");
    await reviewOnce(bin, work);
    step("started the review UI, loaded its page and projection, and stopped it");
    console.log("Smoke test passed.");
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

/** Starts the review UI on a free port, loads its page and projection, then stops it. */
async function reviewOnce(bin, cwd) {
  const child = spawn(process.execPath, [bin, "review", "--port", "0"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (output += chunk));
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new ReleaseError(`The review UI did not start within 60 seconds:\n${output}`)), 60_000);
      const look = () => {
        const match = /running at (http:\/\/\S+)/.exec(output);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      };
      child.stdout.on("data", look);
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(new ReleaseError(`The review UI stopped with code ${code} before it started:\n${output}`));
      });
    });
    const page = await fetch(url);
    const html = await page.text();
    if (!page.ok || !/<script[^>]+src=/.test(html)) {
      throw new ReleaseError(`The review UI's page at ${url} did not load its built script (HTTP ${page.status}).`);
    }
    const script = /<script[^>]+src="([^"]+)"/.exec(html)[1];
    const asset = await fetch(new URL(script, url));
    if (!asset.ok) {
      throw new ReleaseError(`The review UI's script ${script} could not be loaded (HTTP ${asset.status}).`);
    }
    const projection = await fetch(new URL("/api/projection", url));
    if (!projection.ok) {
      throw new ReleaseError(`The review UI's projection could not be loaded (HTTP ${projection.status}).`);
    }
  } finally {
    child.removeAllListeners("exit");
    if (child.exitCode === null) {
      await new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill();
      });
    }
  }
}

/**
 * The whole release, stopping at the first step that fails. A rehearsal needs no
 * tag: it checks only what it can without one, and has no publish step.
 */
export async function runRelease(root, tag, options) {
  const steps = [
    ["running the checks", () => (options.rehearse ? checkRehearsal(root) : checkRelease(root, tag))],
    ["running the tests", () => npm(["test"], root, "inherit")],
    ["building", () => npm(["run", "build"], root, "inherit")],
    ["packing", () => {
      const folder = options.keepPackage ? path.resolve(options.keepPackage) : mkdtempSync(path.join(os.tmpdir(), "release-package-"));
      // npm pack fails when the folder it packs into does not exist yet, as on a fresh checkout.
      mkdirSync(folder, { recursive: true });
      const [packed] = JSON.parse(npm(["pack", "--ignore-scripts", "--json", "--pack-destination", folder], root));
      tarball = path.join(folder, packed.filename);
      console.log(`release: packed ${tarball}`);
    }],
    ["smoke testing the packed package", () => smokeTest(tarball)],
    ...(options.rehearse ? [] : [[options.dryRun ? "publishing (dry run)" : "publishing", () => publish(root, tag, tarball, options.dryRun)]]),
  ];
  let tarball;
  for (const [name, action] of steps) {
    console.log(`release: ${name}`);
    try {
      await action();
    } catch (error) {
      const output = typeof error.stderr === "string" ? error.stderr.trim().split(/\r?\n/).slice(-10).join("\n") : "";
      const reason = error instanceof ReleaseError ? error.message : error.status !== undefined ? `it exited with code ${error.status}${output ? `:\n${output}` : ""}` : String(error);
      throw new ReleaseError(`release: stopped while ${name}, so nothing was published: ${reason}`);
    }
  }
  if (options.rehearse) {
    console.log("release: rehearsal finished; there is no publish step, so nothing was published.");
  }
}

/** Compares two versions such as 1.2.3 and 1.2.3-beta.1; negative when a is lower. */
export function compareVersions(a, b) {
  const parse = (version) => {
    const [core, pre] = version.split(/-(.*)/s);
    return { numbers: core.split(".").map(Number), pre };
  };
  const [x, y] = [parse(a), parse(b)];
  for (let index = 0; index < 3; index += 1) {
    if (x.numbers[index] !== y.numbers[index]) {
      return x.numbers[index] - y.numbers[index];
    }
  }
  if (x.pre === y.pre) {
    return 0;
  }
  // A version without a pre-release part is higher than the same version with one.
  return x.pre === undefined ? 1 : y.pre === undefined ? -1 : x.pre.localeCompare(y.pre, "en", { numeric: true });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pollInterval = () => Number(process.env.PRODUCT_FACTORY_RELEASE_POLL_MS ?? 15_000);

/** Runs a command, or the Node script standing in for it that tests name in an environment variable. */
function external(command, standInVariable, args, cwd) {
  const standIn = process.env[standInVariable];
  const options = { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] };
  if (standIn) {
    return execFileSync(process.execPath, [standIn, ...args], options);
  }
  return command === "npm" ? npm(args, cwd) : execFileSync(command, args, options);
}

const gh = (root, args) => JSON.parse(external("gh", "PRODUCT_FACTORY_RELEASE_GH", args, root));

/** Whether npm has this version of the package. */
function publishedOnNpm(root, version) {
  try {
    return external("npm", "PRODUCT_FACTORY_RELEASE_REGISTRY", ["view", `${PACKAGE_NAME}@${version}`, "version"], root).trim() !== "";
  } catch (error) {
    if (/E404/.test(`${error.stdout ?? ""}${error.stderr ?? ""}`)) {
      return false;
    }
    throw new ReleaseError(`Could not ask npm whether ${version} is published: ${String(error.stderr ?? error.message).trim()}`);
  }
}

/** Waits for the CI run on main for a commit; throws unless it passed. */
async function confirmCi(root, commit, stop) {
  for (let waited = false; ; waited = true) {
    let runs;
    try {
      runs = gh(root, ["run", "list", "--workflow", CI_WORKFLOW, "--commit", commit, "--event", "push", "--limit", "20", "--json", "status,conclusion,url"]);
    } catch (error) {
      throw stop(`The GitHub CLI could not confirm that CI passed for ${commit.slice(0, 7)}: ${String(error.stderr ?? error.message).trim()}`);
    }
    const [latest] = runs;
    if (!latest) {
      throw stop(`The GitHub CLI found no CI run on main for ${commit.slice(0, 7)}, so it cannot confirm that CI passed. Wait for the run to start, then try again.`);
    }
    if (latest.status === "completed") {
      if (latest.conclusion !== "success") {
        throw stop(`CI did not pass for ${commit.slice(0, 7)} on main (${latest.conclusion}): ${latest.url}`);
      }
      return;
    }
    if (!waited) {
      console.log(`release: waiting for CI on main to finish: ${latest.url}`);
    }
    await sleep(pollInterval());
  }
}

/** Sets the version in package.json and package-lock.json, keeping their line endings. */
function setVersion(root, version) {
  for (const name of ["package.json", "package-lock.json"]) {
    const file = path.join(root, name);
    if (!existsSync(file)) {
      continue;
    }
    const text = readFileSync(file, "utf8");
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const json = JSON.parse(text);
    json.version = version;
    if (json.packages?.[""]) {
      json.packages[""].version = version;
    }
    writeFileSync(file, `${JSON.stringify(json, null, 2).replace(/\n/g, eol)}${eol}`, "utf8");
  }
}

/** Waits for the release workflow run the tag push started, and reports whether it published. */
async function watchRelease(root, version, commit, known) {
  const list = () => gh(root, ["run", "list", "--workflow", RELEASE_WORKFLOW, "--event", "push", "--limit", "20", "--json", "databaseId,status,conclusion,url,headSha"]);
  const appearBy = Date.now() + Math.max(300_000, pollInterval() * 20);
  let run;
  while (!(run = list().find((candidate) => !known.has(candidate.databaseId) && candidate.headSha === commit))) {
    if (Date.now() > appearBy) {
      throw new ReleaseError(`The release workflow did not start after the tag v${version} was pushed. Check GitHub Actions.`);
    }
    await sleep(pollInterval());
  }
  console.log(`release: the release workflow rehearses on Linux, Windows and macOS, then publishes: ${run.url}`);
  let view;
  while ((view = gh(root, ["run", "view", String(run.databaseId), "--json", "status,conclusion,url,jobs"])).status !== "completed") {
    await sleep(pollInterval());
  }
  if (view.conclusion === "success") {
    console.log(`Published ${version} to npm as ${PACKAGE_NAME}.`);
    return;
  }
  const jobs = view.jobs ?? [];
  const failedStep = jobs.flatMap((job) => (job.steps ?? []).filter((step) => step.conclusion === "failure").map((step) => `${job.name}: ${step.name}`))[0];
  const failedJob = jobs.find((job) => job.conclusion === "failure")?.name;
  throw new ReleaseError(
    `Release ${version} was not published: the release workflow failed at ${failedStep ?? failedJob ?? view.conclusion}. See ${view.url}\n` +
      `Fix the cause on main, then run npm run release -- ${version} again.`,
  );
}

/**
 * Releases a version with one command: checks the repository, sets the version, writes
 * its compatibility fixture, commits and pushes main, tags and pushes the tag, and
 * reports whether the release workflow published it. For a version that is set but not
 * on npm it resumes: it rewrites the fixture, commits any change and moves the tag.
 */
export async function releaseVersion(root, version) {
  const stop = (why) => new ReleaseError(`${why} Nothing was changed.`);
  if (!VERSION_PATTERN.test(version ?? "")) {
    throw stop(`'${version ?? ""}' is not a version; give one such as 1.2.3.`);
  }
  const branch = tryGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== "main") {
    throw stop(`The checkout is on ${branch ?? "no branch"}, not main. Switch to main first.`);
  }
  if (git(root, ["status", "--porcelain"]) !== "") {
    throw stop("The checkout has uncommitted changes. Commit or remove them first.");
  }
  if (tryGit(root, ["fetch", "--quiet", "origin", "main"]) === undefined) {
    throw stop("Could not fetch main from origin.");
  }
  const start = git(root, ["rev-parse", "HEAD"]);
  if (start !== git(root, ["rev-parse", "origin/main"])) {
    throw stop("The checkout differs from origin/main. Pull or push so that they match first.");
  }
  const current = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
  const resuming = version === current;
  if (!resuming && compareVersions(version, current) <= 0) {
    throw stop(`${version} is not higher than ${current}, the version in package.json.`);
  }
  if (publishedOnNpm(root, version)) {
    throw stop(`npm already has ${PACKAGE_NAME}@${version}.`);
  }
  const tag = `v${version}`;
  const remoteTag = () => git(root, ["ls-remote", "--tags", "origin", `refs/tags/${tag}`]) !== "";
  if (!resuming && (tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]) !== undefined || remoteTag())) {
    throw stop(`The tag ${tag} already exists, but package.json says ${current}.`);
  }
  await confirmCi(root, start, stop);
  console.log(resuming ? `release: resuming the release of ${version}, which npm does not have yet` : `release: releasing ${version}`);

  // From here on, a failure before main is pushed puts the checkout back as it was.
  const undo = () => {
    git(root, ["reset", "--hard", "--quiet", start]);
    git(root, ["clean", "-fdq", "--", "compatibility-fixtures"]);
  };
  const work = mkdtempSync(path.join(os.tmpdir(), "release-version-"));
  try {
    if (!resuming) {
      setVersion(root, version);
      console.log("release: set the version in package.json and package-lock.json");
    }
    console.log("release: building");
    npm(["run", "build"], root, "inherit");
    const [packed] = JSON.parse(npm(["pack", "--ignore-scripts", "--json", "--pack-destination", work], root));
    // npm does not have this version, so its fixture may still be rewritten.
    execFileSync(process.execPath, [path.join(SCRIPTS, "write-compatibility-fixture.mjs"), "--package", path.join(work, packed.filename), "--out", path.join(root, "compatibility-fixtures"), "--replace"], { cwd: root, stdio: "inherit" });
    execFileSync("git", ["add", "-A", "--", "package.json", ...(existsSync(path.join(root, "package-lock.json")) ? ["package-lock.json"] : []), path.posix.join("compatibility-fixtures", version)], { cwd: root, stdio: "ignore" });
    if (tryGit(root, ["diff", "--cached", "--quiet"]) === undefined) {
      const message = resuming ? `Update the ${version} compatibility fixture` : `Release ${version}`;
      execFileSync("git", ["commit", "--quiet", "-m", message], { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
      console.log(`release: committed "${message}"`);
    } else {
      console.log("release: the compatibility fixture is unchanged");
    }
    if (git(root, ["rev-parse", "HEAD"]) !== start) {
      console.log("release: pushing main; its pre-push hook runs the checks and tests");
      try {
        execFileSync("git", ["push", "origin", "main"], { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
      } catch {
        throw new ReleaseError(
          `Pushing main failed, so no tag was created and nothing was published; main is back as it was. Fix the cause, then run npm run release -- ${version} again.`,
        );
      }
    }
  } catch (error) {
    undo();
    if (error instanceof ReleaseError) {
      throw error;
    }
    throw new ReleaseError(`release: stopped before pushing main, so nothing was tagged or published; main is back as it was: ${String(error.stderr ?? error.message).trim()}`);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  const commit = git(root, ["rev-parse", "HEAD"]);
  const known = new Set(gh(root, ["run", "list", "--workflow", RELEASE_WORKFLOW, "--event", "push", "--limit", "20", "--json", "databaseId"]).map((run) => run.databaseId));
  // Moving the tag is safe only because npm does not have this version, as checked above.
  if (tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]) !== undefined) {
    git(root, ["tag", "-d", tag]);
  }
  if (remoteTag()) {
    console.log(`release: moving the tag ${tag}, because npm does not have ${version}`);
    git(root, ["push", "--quiet", "origin", `:refs/tags/${tag}`]);
  }
  git(root, ["tag", tag, commit]);
  try {
    execFileSync("git", ["push", "--quiet", "origin", `refs/tags/${tag}`], { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
  } catch {
    throw new ReleaseError(`Pushing the tag ${tag} failed, so nothing was published. Run npm run release -- ${version} again.`);
  }
  console.log(`release: pushed the tag ${tag}`);
  await watchRelease(root, version, commit, known);
}

async function main(args) {
  const [command] = args;
  const root = process.cwd();
  switch (command) {
    case "check":
      console.log(`Release checks passed for ${PACKAGE_NAME}@${checkRelease(root, option(args, "tag"))}.`);
      return;
    case "publish":
      publish(root, option(args, "tag"), option(args, "package"), args.includes("--dry-run"));
      return;
    case "smoke-test":
      await smokeTest(option(args, "package"));
      return;
    case "run": {
      if (args[1] !== undefined && !args[1].startsWith("--")) {
        await releaseVersion(root, args[1]);
        return;
      }
      const rehearse = args.includes("--rehearse");
      if (rehearse === (option(args, "tag") !== undefined)) {
        throw new ReleaseError("Give either --tag vX.Y.Z, to release that tag, or --rehearse, to rehearse the release of this checkout without a tag.");
      }
      await runRelease(root, option(args, "tag"), { rehearse, dryRun: args.includes("--dry-run"), keepPackage: option(args, "keep-package") });
      return;
    }
    default:
      throw new ReleaseError(
        "Usage: release.mjs run <x.y.z> | run (--tag vX.Y.Z [--dry-run] | --rehearse) [--keep-package <folder>] | check --tag vX.Y.Z | smoke-test --package <tgz> | publish --tag vX.Y.Z --package <tgz> [--dry-run]",
      );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exit(1);
  });
}
