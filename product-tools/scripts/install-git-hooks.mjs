#!/usr/bin/env node
// Points this clone's Git hooks at the committed .githooks/ directory.
// Runs automatically from the npm "prepare" script during `npm install`.
// Does nothing (and never fails the install) when not inside a Git work tree.
import { execFileSync } from "node:child_process";

try {
  execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { stdio: "ignore" });
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" });
  console.log("Git hooks enabled: core.hooksPath=.githooks");
} catch {
  // Not a Git checkout, or Git is unavailable; leave hooks unconfigured.
}
