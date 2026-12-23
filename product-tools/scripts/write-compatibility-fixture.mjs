// SPDX-License-Identifier: GPL-3.0-or-later
// Writes the compatibility fixture for a release: a sample product history that
// uses every event type, recorded only with the commands of that release's packed
// package, into compatibility-fixtures/<version>/product-events/. Every later
// release's tests validate and project it, so old histories keep loading.
//
//   npm run write-compatibility-fixture -- --package richardthombs-product-factory-0.1.0.tgz
//
// Fixed timestamps make the same package write the same files every time.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACKAGE_NAME = "@richardthombs/product-factory";

function usage(message) {
  console.error(`${message}\nUsage: write-compatibility-fixture --package <packed .tgz> [--out <folder>] [--replace]`);
  process.exit(2);
}

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function npm(args, cwd) {
  const windows = process.platform === "win32";
  return execFileSync(windows ? "npm.cmd" : "npm", windows ? args.map((arg) => `"${arg}"`) : args, { cwd, encoding: "utf8", shell: windows, stdio: ["ignore", "pipe", "pipe"] });
}

/** The commands that record the sample product, in order; between them they write every event type. */
export const FIXTURE_COMMANDS = [
  ["create-product", "--name", "Sample product", "--description", "A product history written by one release, for later releases to read."],
  ["change-product", "--description", "A sample product history that every later release must keep reading."],
  ["create-capability", "--name", "Plan work", "--description", "Plans the work to be done."],
  ["create-capability", "--name", "Track work", "--description", "Tracks the work in progress."],
  ["change-capability", "--capability", "CAP-001", "--description", "Plans the work to be done and who does it."],
  ["set-capability-status", "--capability", "CAP-001", "--status", "scoped", "--reason", "Its first features are defined."],
  ["create-feature", "--capability", "CAP-001", "--name", "Create a plan", "--description", "Creates a plan."],
  ["create-requirement", "--feature", "FEAT-001", "--description", "The system shall create a plan."],
  ["create-acceptance-criterion", "--requirement", "REQ-001", "--text", "Given a goal, when a plan is created, then it is saved."],
  ["create-feature", "--capability", "CAP-001", "--name", "Share a plan", "--description", "Shares a plan."],
  ["create-requirement", "--feature", "FEAT-002", "--description", "The system shall share a plan."],
  ["create-acceptance-criterion", "--requirement", "REQ-002", "--text", "Given a plan, when it is shared, then others can read it."],
  ["change-feature", "--feature", "FEAT-001", "--name", "Create plans", "--description", "Creates and saves plans."],
  ["set-feature-status", "--feature", "FEAT-001", "--status", "in_delivery", "--reason", "Being built."],
  ["create-requirement", "--feature", "FEAT-001", "--description", "The system shall name each plan."],
  ["create-acceptance-criterion", "--requirement", "REQ-003", "--text", "Given a new plan, when it is saved, then it has a name."],
  ["create-acceptance-criterion", "--requirement", "REQ-001", "--text", "Given a goal without a title, when a plan is created, then it is refused."],
  ["change-requirement", "--requirement", "REQ-001", "--description", "The system shall create and save a plan."],
  ["change-acceptance-criterion", "--acceptance-criterion", "AC-001", "--text", "Given a goal, when a plan is created, then it is saved with the goal."],
  ["create-test", "--acceptance-criterion", "AC-001", "--description", "Create a plan from a goal; it is saved with the goal."],
  ["create-test", "--acceptance-criterion", "AC-004", "--description", "Create a plan from a goal without a title; it is refused."],
  ["create-test", "--acceptance-criterion", "AC-002", "--description", "Share a plan; another user can read it.", "--exclude-platform", "windows"],
  ["change-test", "--test", "TEST-001", "--description", "Create a plan from a goal; it is saved, holding the goal."],
  ["move-feature", "--feature", "FEAT-002", "--capability", "CAP-002"],
  ["move-requirement", "--requirement", "REQ-003", "--feature", "FEAT-002"],
  ["move-acceptance-criterion", "--acceptance-criterion", "AC-002", "--requirement", "REQ-001"],
  ["move-test", "--test", "TEST-003", "--acceptance-criterion", "AC-001"],
  ["deprecate-test", "--test", "TEST-002", "--reason", "Covered by the criterion's own deprecation."],
  ["deprecate-acceptance-criterion", "--acceptance-criterion", "AC-004", "--reason", "Plans no longer need a title."],
  ["deprecate-requirement", "--requirement", "REQ-003", "--reason", "Names are now optional."],
  ["deprecate-feature", "--feature", "FEAT-002", "--reason", "Sharing moved to another product."],
  ["create-work-package", "--name", "Plan creation", "--brief", "Build plan creation.", "--size", "small"],
  ["create-work-package", "--name", "Plan naming", "--brief", "Build plan naming."],
  ["change-work-package", "--work-package", "WP-002", "--size", "medium"],
  ["add-work-package-dependency", "--work-package", "WP-002", "--depends-on", "WP-001"],
  ["add-work-package-context", "--work-package", "WP-002", "--context", "WP-001"],
  ["remove-work-package-dependency", "--work-package", "WP-002", "--depends-on", "WP-001"],
  ["remove-work-package-context", "--work-package", "WP-002", "--context", "WP-001"],
  ["create-deliverable", "--work-package", "WP-001", "--kind", "criteria", "--name", "Plan criteria", "--description", "The criteria for plans."],
  ["create-deliverable", "--work-package", "WP-001", "--kind", "task", "--name", "Docs", "--description", "Update the docs.", "--done-when", "The README describes plans."],
  ["change-deliverable", "--deliverable", "DEL-002", "--description", "Update the user docs."],
  ["move-deliverable", "--deliverable", "DEL-002", "--work-package", "WP-002"],
  ["create-deliverable", "--work-package", "WP-002", "--kind", "criteria", "--name", "Naming criteria", "--description", "The criteria for naming."],
  ["add-deliverable-criterion", "--deliverable", "DEL-001", "--acceptance-criterion", "AC-001"],
  ["add-deliverable-criterion", "--deliverable", "DEL-001", "--acceptance-criterion", "AC-004"],
  ["move-deliverable-criterion", "--deliverable", "DEL-003", "--acceptance-criterion", "AC-001"],
  ["remove-deliverable-criterion", "--deliverable", "DEL-001", "--acceptance-criterion", "AC-004"],
  ["change-acceptance-criterion", "--acceptance-criterion", "AC-001", "--text", "Given a goal, when a plan is created, then it is saved with the goal and a date."],
  ["update-deliverable-criterion", "--acceptance-criterion", "AC-001", "--reason", "Plans now record when they were created."],
  ["set-deliverable-status", "--deliverable", "DEL-002", "--status", "in-progress"],
  ["create-work-package", "--name", "Plan release", "--brief", "Release plans."],
  ["create-deliverable", "--work-package", "WP-003", "--kind", "owner-action", "--name", "Announce", "--description", "Tell users.", "--done-when", "Users have been told."],
  ["set-deliverable-status", "--deliverable", "DEL-004", "--status", "done"],
  ["deliver-work-package", "--work-package", "WP-003"],
  ["deprecate-deliverable", "--deliverable", "DEL-002", "--reason", "The docs are written elsewhere."],
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tarball = option("package");
  if (!tarball) {
    usage("Give the packed package with --package.");
  }
  if (!existsSync(tarball)) {
    usage(`The package ${tarball} does not exist.`);
  }
  const out = path.resolve(option("out") ?? path.join(repositoryRoot, "compatibility-fixtures"));

  const work = mkdtempSync(path.join(os.tmpdir(), "compatibility-fixture-"));
  try {
    execFileSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: work, stdio: "ignore" });
    writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "compatibility-fixture", private: true }), "utf8");
    npm(["install", "--no-audit", "--no-fund", "--prefer-offline", path.resolve(tarball)], work);
    const packageRoot = path.join(work, "node_modules", ...PACKAGE_NAME.split("/"));
    const version = JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8")).version;
    const target = path.join(out, version);
    if (existsSync(target)) {
      if (!process.argv.includes("--replace")) {
        console.error(`${target} already exists. A released version's fixture must not change; give --replace only for a version not yet released.`);
        process.exit(1);
      }
      rmSync(target, { recursive: true, force: true });
    }

    const bin = path.join(packageRoot, "bin", "product-factory.js");
    const start = Date.parse("2026-01-01T00:00:00Z");
    FIXTURE_COMMANDS.forEach((args, index) => {
      const occurredAt = new Date(start + index * 60_000).toISOString().replace(".000Z", "Z");
      execFileSync(process.execPath, [bin, ...args, "--actor-type", "system", "--actor-id", "compatibility-fixture", "--occurred-at", occurredAt], { cwd: work, stdio: ["ignore", "ignore", "pipe"] });
    });

    cpSync(path.join(work, "product-events"), path.join(target, "product-events"), { recursive: true });
    console.log(`Wrote the compatibility fixture for ${version} to ${path.relative(process.cwd(), target) || target}.`);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
