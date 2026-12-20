import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { loadGitBranchEvents } from "../src/delta/gitEvents.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("events on a Git branch", () => {
  // Regression: macOS's /var is a link to /private/var, and Windows temporary folders can be
  // spelled with short names, so Git may report the repository at a different path from the one given.
  it("loads a branch's events when the repository is reached through a link", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "git-events-"));
    tempDirs.push(root);
    const repository = path.join(root, "repository");
    const common = { eventsRoot: path.join(repository, "product-events"), modelRoot: path.join(repository, "product-model") };
    await createProduct({ ...common, name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z" });
    await createCapability({ ...common, name: "C", description: "Capability.", occurredAt: "2026-06-01T09:01:00.000Z" });
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repository, encoding: "utf8" });
    git("init", "--quiet", "--initial-branch=main");
    git("add", "product-events");
    git("commit", "--quiet", "-m", "model");

    // A junction on Windows needs no special rights; elsewhere it is a symbolic link.
    const linked = path.join(root, "linked");
    await symlink(repository, linked, process.platform === "win32" ? "junction" : "dir");

    const events = await loadGitBranchEvents("main", path.join(linked, "product-events"), linked);
    expect(events.map(({ event }) => event.type)).toEqual(["ProductCreated", "CapabilityAdded"]);
  });
});
