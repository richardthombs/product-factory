import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changeAcceptanceCriterion } from "../../product-tools/src/commands/changeAcceptanceCriterion.js";
import { changeCapability } from "../../product-tools/src/commands/changeCapability.js";
import { createCapability } from "../../product-tools/src/commands/createCapability.js";
import { createProduct } from "../../product-tools/src/commands/createProduct.js";
import { createFeatureWithRequirement } from "../../product-tools/tests/helpers/specify.js";
import type { BranchDeltaEntityView, BranchDeltaView, ProjectionResponse } from "../src/contract/projectionViewModel.js";
import { startReviewServer } from "../src/server/reviewServer.js";
import { openStream } from "./helpers/projectionStream.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** A temporary Git repository on main, with the product and one capability committed. */
async function repository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "delta-live-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const common = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet", "--initial-branch=main");
  // Only the events are committed, so that a rebase never meets the generated model's files changed on both sides.
  await writeFile(path.join(root, ".gitignore"), "product-model/\n", "utf8");
  await createProduct({ ...common, name: "P", description: "Product.", occurredAt: "2026-06-01T09:00:00.000Z" });
  await createCapability({ ...common, name: "Plan", description: "Planning.", occurredAt: "2026-06-01T09:01:00.000Z" });
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "--quiet", "-m", message);
  };
  commit("product");
  /** Starts a review server on the repository, with live updates, and opens the stream its page listens to. */
  const open = async () => {
    const server = await startReviewServer({ eventsRoot: common.eventsRoot, port: 0, serveUi: false });
    cleanups.push(() => server.close());
    return openStream(server, (cleanup) => cleanups.push(cleanup));
  };
  return { root, common, git, commit, open };
}

type OkDelta = Extract<BranchDeltaView, { status: "ok" }>;

/** The pushed branch delta, when it was worked out. */
function deltaOf(response: ProjectionResponse): OkDelta | undefined {
  const delta = response.status === "ok" ? response.projection.branchDelta : undefined;
  return delta?.status === "ok" ? delta : undefined;
}

/** Each entity the delta says the branch changed, as its id and title. */
function changed(response: ProjectionResponse): string[] {
  const visit = (entity: BranchDeltaEntityView): string[] => [...(entity.changes.length > 0 ? [`${entity.id} ${entity.title}`] : []), ...entity.children.flatMap(visit)];
  return deltaOf(response)?.entities.flatMap(visit) ?? [];
}

/** How long a push may take after a change, measured from when the change finished; Git is slow on Windows while the whole suite runs. */
const WITHIN_MS = 5000;

describe("live updates on the delta page", () => {
  it("pushes the new delta when a command adds an event on the branch [TEST-499]", async () => {
    const repo = await repository();
    repo.git("checkout", "--quiet", "-b", "feature");
    const stream = await repo.open();
    await stream.next((response) => deltaOf(response) !== undefined && changed(response).length === 0, 10_000);

    await createCapability({ ...repo.common, name: "Ship", description: "Shipping.", occurredAt: "2026-06-02T09:00:00.000Z" });
    const changedAt = Date.now();
    const pushed = await stream.next((response) => changed(response).length > 0, 10_000);
    expect(Date.now() - changedAt).toBeLessThan(WITHIN_MS);
    expect(changed(pushed)).toEqual(["CAP-002 Ship"]);
  });

  it("pushes the delta since the new merge-base when the branch is rebased onto main [TEST-500]", async () => {
    const repo = await repository();
    const before = repo.git("rev-parse", "main");
    repo.git("checkout", "--quiet", "-b", "feature");
    await createCapability({ ...repo.common, name: "Ship", description: "Shipping.", occurredAt: "2026-06-02T09:00:00.000Z" });
    repo.commit("ship");
    repo.git("checkout", "--quiet", "main");
    await changeCapability({ ...repo.common, capabilityId: "CAP-001", description: "Planning, done well.", occurredAt: "2026-06-03T09:00:00.000Z" });
    repo.commit("main moves on");
    const after = repo.git("rev-parse", "main");
    repo.git("checkout", "--quiet", "feature");
    const stream = await repo.open();
    await stream.next((response) => deltaOf(response)?.mergeBase === before, 10_000);

    repo.git("rebase", "--quiet", "main");
    const changedAt = Date.now();
    const pushed = await stream.next((response) => deltaOf(response)?.mergeBase === after, 10_000);
    expect(Date.now() - changedAt).toBeLessThan(WITHIN_MS);
    expect(changed(pushed)).toEqual(["CAP-002 Ship"]);
  });

  it("pushes a new reconciliation, with the same delta, when origin/main moves as a fetch moves it [TEST-501]", async () => {
    const repo = await repository();
    await createFeatureWithRequirement({
      ...repo.common, capabilityId: "CAP-001", name: "Plans", description: "Plans.", requirementDescription: "Plans are kept.",
      acceptanceCriterionTexts: ["Given a plan, when it is saved, then it is kept."], occurredAt: "2026-06-01T09:10:00.000Z",
    });
    repo.commit("feature");
    repo.git("update-ref", "refs/remotes/origin/main", "main");
    // What a fetch will bring: a commit on main that rewords the criterion the branch also rewords.
    repo.git("checkout", "--quiet", "-b", "upstream");
    await changeAcceptanceCriterion({ ...repo.common, acceptanceCriterionId: "AC-001", text: "Given a plan, when it is saved, then it is kept safe.", occurredAt: "2026-06-02T09:00:00.000Z" });
    repo.commit("upstream rewords AC-001");
    const upstream = repo.git("rev-parse", "upstream");
    repo.git("checkout", "--quiet", "main");
    repo.git("checkout", "--quiet", "-b", "feature");
    await changeAcceptanceCriterion({ ...repo.common, acceptanceCriterionId: "AC-001", text: "Given a plan, when it is saved, then it is kept for a year.", occurredAt: "2026-06-03T09:00:00.000Z" });
    const stream = await repo.open();
    const first = await stream.next((response) => deltaOf(response)?.reconciliation?.status === "clean", 10_000);

    repo.git("update-ref", "refs/remotes/origin/main", upstream);
    const changedAt = Date.now();
    const pushed = await stream.next((response) => deltaOf(response)?.reconciliation?.status === "conflicts", 10_000);
    expect(Date.now() - changedAt).toBeLessThan(WITHIN_MS);
    const reconciliation = deltaOf(pushed)!.reconciliation!;
    expect(reconciliation.status === "conflicts" && reconciliation.baseCommit).toBe(upstream);
    expect(reconciliation.status === "conflicts" && reconciliation.conflicts.map((conflict) => conflict.entityId)).toEqual(["AC-001"]);
    expect(deltaOf(pushed)!.mergeBase).toBe(deltaOf(first)!.mergeBase);
    expect(changed(pushed)).toEqual(changed(first));
  });

  it("pushes the other branch's delta and reconciliation when it is checked out [TEST-502]", async () => {
    const repo = await repository();
    repo.git("checkout", "--quiet", "-b", "ship");
    await createCapability({ ...repo.common, name: "Ship", description: "Shipping.", occurredAt: "2026-06-02T09:00:00.000Z" });
    repo.commit("ship");
    repo.git("checkout", "--quiet", "main");
    repo.git("checkout", "--quiet", "-b", "bill");
    await createCapability({ ...repo.common, name: "Bill", description: "Billing.", occurredAt: "2026-06-03T09:00:00.000Z" });
    repo.commit("bill");
    repo.git("checkout", "--quiet", "ship");
    const stream = await repo.open();
    await stream.next((response) => changed(response).includes("CAP-002 Ship"), 10_000);

    repo.git("checkout", "--quiet", "bill");
    const changedAt = Date.now();
    const pushed = await stream.next((response) => changed(response).includes("CAP-002 Bill"), 10_000);
    expect(Date.now() - changedAt).toBeLessThan(WITHIN_MS);
    expect(changed(pushed)).toEqual(["CAP-002 Bill"]);
    expect(deltaOf(pushed)!.reconciliation).toEqual({ status: "clean", baseCommit: repo.git("rev-parse", "main") });
  });
});