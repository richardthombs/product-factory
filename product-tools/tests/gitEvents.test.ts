import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCapability } from "../src/commands/createCapability.js";
import { createProduct } from "../src/commands/createProduct.js";
import { branchDelta } from "../src/delta/branchDelta.js";
import { loadGitBranchEvents } from "../src/delta/gitEvents.js";
import { reconcileEvents } from "../src/reconciliation/reconcileEvents.js";
import YAML from "yaml";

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
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git("init", "--quiet", "--initial-branch=main");
    git("add", "product-events");
    git("commit", "--quiet", "-m", "model");

    // A junction on Windows needs no special rights; elsewhere it is a symbolic link.
    const linked = path.join(root, "linked");
    await symlink(repository, linked, process.platform === "win32" ? "junction" : "dir");

    const events = await loadGitBranchEvents("main", path.join(linked, "product-events"), linked);
    expect(events.map(({ event }) => event.type)).toEqual(["ProductCreated", "CapabilityAdded"]);
  });

  describe("reading the base branch's events", () => {
    /** A temporary Git repository on main, with helpers to write events directly and run Git. */
    async function repository(prefix: string) {
      const root = await mkdtemp(path.join(os.tmpdir(), prefix));
      tempDirs.push(root);
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      git("init", "--quiet", "--initial-branch=main");
      const relativeFile = (sequence: number) =>
        `product-events/2026/06/01/EVT-20260601-${String(sequence).padStart(4, "0")}-${sequence === 1 ? "product-created" : "capability-added"}.yaml`;
      /** Writes an event file: event 1 creates the product, and every later one adds a capability. */
      const writeEvent = async (sequence: number, name = `Capability ${sequence}`) => {
        const id = `EVT-20260601-${String(sequence).padStart(4, "0")}`;
        const minutes = String(Math.floor(sequence / 60)).padStart(2, "0");
        const seconds = String(sequence % 60).padStart(2, "0");
        const event = {
          id,
          type: sequence === 1 ? "ProductCreated" : "CapabilityAdded",
          occurred_at: `2026-06-01T09:${minutes}:${seconds}Z`,
          actor: { type: "agent", id: "test" },
          payload: sequence === 1
            ? { product_id: "PROD-001", name, description: "Product." }
            : { capability_id: `CAP-${String(sequence - 1).padStart(3, "0")}`, name, description: "Capability." },
        };
        const file = path.join(root, relativeFile(sequence));
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, YAML.stringify(event));
      };
      const commit = (message: string) => {
        git("add", "-A");
        git("commit", "--quiet", "-m", message);
      };
      return { root, eventsRoot: path.join(root, "product-events"), git, writeEvent, commit, relativeFile };
    }

    it("runs the same number of Git commands whatever the number of base events, loading exactly the base branch's events [TEST-256]", async () => {
      const counts: number[] = [];
      for (const size of [20, 200]) {
        const repo = await repository(`base-events-${size}-`);
        for (let sequence = 1; sequence <= size; sequence += 1) {
          await repo.writeEvent(sequence);
        }
        repo.commit("base");
        repo.git("checkout", "--quiet", "-b", "feature");
        await repo.writeEvent(size + 1);
        await repo.writeEvent(size + 2);
        repo.commit("feature");

        let commands = 0;
        const loaded = await loadGitBranchEvents("main", repo.eventsRoot, repo.root, { onGitCommand: () => (commands += 1) });
        counts.push(commands);

        expect(loaded.map(({ event }) => event.id)).toEqual(
          Array.from({ length: size }, (_, index) => `EVT-20260601-${String(index + 1).padStart(4, "0")}`),
        );
        // Spot-check contents against Git itself, one file at a time.
        for (const sequence of [1, Math.floor(size / 2), size]) {
          const fromGit = YAML.parse(repo.git("show", `main:${repo.relativeFile(sequence)}`));
          expect(loaded[sequence - 1].event).toEqual(fromGit);
        }
      }
      expect(counts[0]).toBe(counts[1]);
    });

    it("reads events the base branch gained after the branch left it from the base branch, not the working tree [TEST-257]", async () => {
      const repo = await repository("base-events-ahead-");
      await repo.writeEvent(1);
      await repo.writeEvent(2);
      repo.commit("base");
      repo.git("checkout", "--quiet", "-b", "feature");
      await repo.writeEvent(3, "Branch version");
      repo.commit("feature");
      repo.git("checkout", "--quiet", "main");
      await repo.writeEvent(3, "Main version");
      await repo.writeEvent(4);
      repo.commit("main moves on");
      repo.git("checkout", "--quiet", "feature");

      const loaded = await loadGitBranchEvents("main", repo.eventsRoot, repo.root);
      expect(loaded.map(({ event }) => event.id)).toEqual(["EVT-20260601-0001", "EVT-20260601-0002", "EVT-20260601-0003", "EVT-20260601-0004"]);
      expect((loaded[2].event.payload as { name: string }).name).toBe("Main version");
      expect(await readFile(path.join(repo.root, repo.relativeFile(3)), "utf8")).toContain("Branch version");
    });

    it("refuses to compare when the branch has changed or removed accepted events [TEST-258]", async () => {
      const repo = await repository("base-events-rewritten-");
      for (const sequence of [1, 2, 3]) {
        await repo.writeEvent(sequence);
      }
      repo.commit("base");
      repo.git("checkout", "--quiet", "-b", "feature");
      await repo.writeEvent(1, "Rewritten");
      repo.commit("rewrite history");
      await rm(path.join(repo.root, repo.relativeFile(2)));

      const options = { baseBranch: "main", eventsRoot: repo.eventsRoot, cwd: repo.root };
      for (const run of [() => branchDelta(options), () => reconcileEvents(options)]) {
        const failure = run().then(() => null, (error: Error) => error.message);
        const message = await failure;
        expect(message).toContain("Accepted events must not be changed");
        expect(message).toContain(`${repo.relativeFile(1)} (changed)`);
        expect(message).toContain(`${repo.relativeFile(2)} (removed)`);
      }
    });
  });
});
