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
//
// Each exits non-zero, publishing nothing, if anything fails. Run from the repository.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readTarFile } from "./tarball.mjs";

const PACKAGE_NAME = "@richardthombs/product-factory";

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
      const rehearse = args.includes("--rehearse");
      if (rehearse === (option(args, "tag") !== undefined)) {
        throw new ReleaseError("Give either --tag vX.Y.Z, to release that tag, or --rehearse, to rehearse the release of this checkout without a tag.");
      }
      await runRelease(root, option(args, "tag"), { rehearse, dryRun: args.includes("--dry-run"), keepPackage: option(args, "keep-package") });
      return;
    }
    default:
      throw new ReleaseError(
        "Usage: release.mjs run (--tag vX.Y.Z [--dry-run] | --rehearse) [--keep-package <folder>] | check --tag vX.Y.Z | smoke-test --package <tgz> | publish --tag vX.Y.Z --package <tgz> [--dry-run]",
      );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof ReleaseError ? error.message : error);
    process.exit(1);
  });
}
