import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { executeCommand } from "../src/cli/args.js";
import { command as changeWorkPackageCommand } from "../src/cli/change-work-package.js";
import { command as createWorkPackageCommand } from "../src/cli/create-work-package.js";
import { createProduct } from "../src/commands/createProduct.js";
import { addWorkPackageLink, changeWorkPackage, createWorkPackage, removeWorkPackageLink } from "../src/commands/workPackages.js";
import { validateEvents } from "../src/validation/validateEvents.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

type Store = { eventsRoot: string; modelRoot: string };

/** A new event store holding only a product, ready for work packages. */
async function newStore(): Promise<Store> {
  const root = await mkdtemp(path.join(os.tmpdir(), "work-packages-"));
  tempDirs.push(root);
  const store = { eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") };
  await createProduct({ name: "Sample", description: "A product used as test data.", occurredAt: "2026-06-01T09:00:00.000Z", ...store });
  return store;
}

/** Creates work packages named A, B, C… and returns their ids. */
async function workPackages(store: Store, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const name = String.fromCharCode(65 + index);
    ids.push((await createWorkPackage({ name, brief: `Build ${name}.`, ...store })).workPackageId);
  }
  return ids;
}

async function eventFiles(store: Store): Promise<string[]> {
  return (await readdir(store.eventsRoot, { recursive: true })).filter((file) => file.endsWith(".yaml")).sort();
}

/** The generated model file of a work package, parsed. */
async function workPackageFile(store: Store, id: string): Promise<Record<string, unknown>> {
  const folder = path.join(store.modelRoot, "work-packages");
  const file = (await readdir(folder)).find((name) => name.startsWith(`${id}-`));
  expect(file, `${id} has no model file`).toBeDefined();
  return YAML.parse(await readFile(path.join(folder, file!), "utf8"));
}

/** Runs a command in this process, as the CLI would, capturing what it prints. */
async function run(spec: typeof createWorkPackageCommand, argv: string[]) {
  let out = "";
  let err = "";
  const code = await executeCommand(spec, argv, { out: (text) => (out += text), err: (text) => (err += text) });
  return { code, out, err };
}

describe("work packages", () => {
  it("creates a work package with the next WP- id, one WorkPackageAdded event and a model file [TEST-387]", async () => {
    const store = await newStore();
    const before = await eventFiles(store);

    const result = await createWorkPackage({
      name: "Work packages and links",
      brief: "Introduce work packages.\n\n- one\n- two",
      size: "medium",
      occurredAt: "2026-06-01T10:00:00.000Z",
      ...store,
    });

    expect(result.workPackageId).toBe("WP-001");
    const added = (await eventFiles(store)).filter((file) => !before.includes(file));
    expect(added).toHaveLength(1);
    const event = YAML.parse(await readFile(path.join(store.eventsRoot, added[0]), "utf8"));
    expect(event.type).toBe("WorkPackageAdded");
    expect(event.payload).toEqual({ work_package_id: "WP-001", name: "Work packages and links", brief: "Introduce work packages.\n\n- one\n- two", size: "medium" });

    expect(await workPackageFile(store, "WP-001")).toEqual({
      id: "WP-001",
      name: "Work packages and links",
      size: "medium",
      revision: 1,
      last_event_id: event.id,
      depends_on: [],
      context: [],
      brief: "Introduce work packages.\n\n- one\n- two",
      status: "not_started",
      out_of_date: false,
      deliverables: [],
    });
    expect((await readdir(path.join(store.modelRoot, "work-packages")))).toEqual(["WP-001-work-packages-and-links.yaml"]);

    const second = await createWorkPackage({ name: "Second", brief: "More.", ...store });
    expect(second.workPackageId).toBe("WP-002");
    expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
  });

  it("refuses a size other than small, medium or large, listing the allowed sizes [TEST-388]", async () => {
    const store = await newStore();
    const folders = ["--events-root", store.eventsRoot, "--model-root", store.modelRoot];
    await createWorkPackage({ name: "A", brief: "Build A.", ...store });
    const before = await eventFiles(store);

    const created = await run(createWorkPackageCommand, ["--name", "B", "--brief", "Build B.", "--size", "huge", ...folders]);
    expect(created.code).toBe(1);
    expect(created.err).toContain("Size 'huge' is not allowed. Use one of: small, medium, large.");

    const changed = await run(changeWorkPackageCommand, ["--work-package", "WP-001", "--size", "huge", ...folders]);
    expect(changed.code).toBe(1);
    expect(changed.err).toContain("Size 'huge' is not allowed. Use one of: small, medium, large.");

    expect(await eventFiles(store)).toEqual(before);
  });

  it("refuses to change a work package to the values it already has [TEST-389]", async () => {
    const store = await newStore();
    await createWorkPackage({ name: "A", brief: "Build A.", size: "small", ...store });
    const before = await eventFiles(store);

    await expect(changeWorkPackage({ workPackageId: "WP-001", name: "A", brief: "Build A.", size: "small", ...store }))
      .rejects.toThrow("Nothing would change: WP-001 already has the name, brief and size given.");
    await expect(changeWorkPackage({ workPackageId: "WP-001", ...store }))
      .rejects.toThrow("Nothing would change: give WP-001 a new name with --name, a new brief with --brief, a new size with --size, or more than one of them.");
    expect(await eventFiles(store)).toEqual(before);

    // Only the values that differ are recorded.
    await changeWorkPackage({ workPackageId: "WP-001", name: "A", brief: "Build A properly.", ...store });
    const events = (await validateEvents(store.eventsRoot)).events;
    expect(events.at(-1)!.event).toMatchObject({ type: "WorkPackageChanged", payload: { work_package_id: "WP-001", brief: "Build A properly." } });
    expect(events.at(-1)!.event.payload).not.toHaveProperty("name");
    expect(await workPackageFile(store, "WP-001")).toMatchObject({ brief: "Build A properly.", revision: 2 });
  });

  it("shows a dependency on the work package that depends, and not on the one depended on [TEST-390]", async () => {
    const store = await newStore();
    const [a, b] = await workPackages(store, 2);

    await addWorkPackageLink("dependency", { workPackageId: b, linkedWorkPackageId: a, ...store });

    expect(await workPackageFile(store, b)).toMatchObject({ depends_on: [a], context: [], revision: 2 });
    expect(await workPackageFile(store, a)).toMatchObject({ depends_on: [], context: [], revision: 1 });
    const last = (await validateEvents(store.eventsRoot)).events.at(-1)!.event;
    expect(last).toMatchObject({
      type: "WorkPackageDependencyAdded",
      payload: { work_package_id: b, depends_on_work_package_id: a },
      metadata: { concurrency: { preconditions: [{ entity_type: "work_package", entity_id: b, expected_revision: 1 }] } },
    });
  });

  it("refuses a dependency that would make a loop, naming the work packages in it [TEST-391]", async () => {
    const store = await newStore();
    const [a, b, c] = await workPackages(store, 3);
    await addWorkPackageLink("dependency", { workPackageId: a, linkedWorkPackageId: b, ...store });
    await addWorkPackageLink("dependency", { workPackageId: b, linkedWorkPackageId: c, ...store });
    const before = await eventFiles(store);

    await expect(addWorkPackageLink("dependency", { workPackageId: c, linkedWorkPackageId: a, ...store }))
      .rejects.toThrow(`Cannot make ${c} depend on ${a}, because that would make a loop of dependencies: ${c} → ${a} → ${b} → ${c}`);
    expect(await eventFiles(store)).toEqual(before);
  });

  it("refuses to make a work package depend on itself or refer to itself for context [TEST-392]", async () => {
    const store = await newStore();
    const [a] = await workPackages(store, 1);
    const before = await eventFiles(store);

    await expect(addWorkPackageLink("dependency", { workPackageId: a, linkedWorkPackageId: a, ...store }))
      .rejects.toThrow(`${a} cannot depend on itself`);
    await expect(addWorkPackageLink("context", { workPackageId: a, linkedWorkPackageId: a, ...store }))
      .rejects.toThrow(`${a} cannot refer to itself for context`);
    expect(await eventFiles(store)).toEqual(before);
  });

  it("removes a dependency and a context reference from the model [TEST-393]", async () => {
    const store = await newStore();
    const [a, b] = await workPackages(store, 2);
    await addWorkPackageLink("dependency", { workPackageId: b, linkedWorkPackageId: a, ...store });
    await addWorkPackageLink("context", { workPackageId: b, linkedWorkPackageId: a, ...store });
    expect(await workPackageFile(store, b)).toMatchObject({ depends_on: [a], context: [a] });

    await removeWorkPackageLink("dependency", { workPackageId: b, linkedWorkPackageId: a, ...store });
    await removeWorkPackageLink("context", { workPackageId: b, linkedWorkPackageId: a, ...store });

    expect(await workPackageFile(store, b)).toMatchObject({ depends_on: [], context: [], revision: 5 });
    expect((await validateEvents(store.eventsRoot)).errors).toEqual([]);
  });

  it("refuses links to missing work packages, links added twice and links removed when absent", async () => {
    const store = await newStore();
    const [a, b] = await workPackages(store, 2);
    await addWorkPackageLink("context", { workPackageId: b, linkedWorkPackageId: a, ...store });

    await expect(addWorkPackageLink("dependency", { workPackageId: b, linkedWorkPackageId: "WP-009", ...store }))
      .rejects.toThrow("Work package 'WP-009' does not exist");
    await expect(addWorkPackageLink("context", { workPackageId: b, linkedWorkPackageId: a, ...store }))
      .rejects.toThrow(`Nothing would change: ${b} already refers to ${a} for context`);
    await expect(removeWorkPackageLink("dependency", { workPackageId: b, linkedWorkPackageId: a, ...store }))
      .rejects.toThrow(`Nothing would change: ${b} does not depend on ${a}`);
    await expect(changeWorkPackage({ workPackageId: "WP-009", name: "X", ...store }))
      .rejects.toThrow("Work package 'WP-009' does not exist");
  });

  it("rejects work package events, however written, that link to a missing work package, to itself or in a loop", async () => {
    const store = await newStore();
    const [a, b] = await workPackages(store, 2);
    await addWorkPackageLink("dependency", { workPackageId: a, linkedWorkPackageId: b, ...store });
    // Dated after the events the commands wrote, which are dated now.
    const folder = path.join(store.eventsRoot, "2099", "01", "01");
    await mkdir(folder, { recursive: true });
    const write = (number: number, type: string, payload: object) => writeFile(
      path.join(folder, `EVT-20990101-000${number}-x.yaml`),
      YAML.stringify({ id: `EVT-20990101-000${number}`, type, occurred_at: `2099-01-01T09:0${number}:00.000Z`, actor: { type: "human", id: "someone" }, payload }),
      "utf8",
    );
    await write(1, "WorkPackageDependencyAdded", { work_package_id: b, depends_on_work_package_id: a });
    await write(2, "WorkPackageContextAdded", { work_package_id: a, context_work_package_id: a });
    await write(3, "WorkPackageChanged", { work_package_id: "WP-009", name: "Missing" });

    const messages = (await validateEvents(store.eventsRoot)).errors.map((error) => error.message);
    expect(messages).toEqual([
      `WorkPackageDependencyAdded would make a loop of dependencies: ${b} → ${a} → ${b}`,
      `WorkPackageContextAdded: work package '${a}' cannot refer to itself`,
      "WorkPackageChanged references missing work package 'WP-009'",
    ]);
  });
});

describe("briefs read from a file", () => {
  const optionsFor = (store: Store) => ["--events-root", store.eventsRoot, "--model-root", store.modelRoot];

  it("records a brief of several paragraphs read with --brief-file, keeping its line breaks [TEST-415]", async () => {
    const store = await newStore();
    const file = path.join(path.dirname(store.eventsRoot), "brief.md");
    await writeFile(file, "Build A.\r\n\r\n## Design\r\n\r\n- one\r\n- two\r\n");

    const created = await run(createWorkPackageCommand, ["--name", "A", "--brief-file", file, ...optionsFor(store)]);
    expect(created.err).toBe("");
    expect(created.code).toBe(0);
    expect((await workPackageFile(store, "WP-001")).brief).toBe("Build A.\n\n## Design\n\n- one\n- two");

    await writeFile(file, "Build A again.\n\nWith a second paragraph.");
    const changed = await run(changeWorkPackageCommand, ["--work-package", "WP-001", "--brief-file", file, ...optionsFor(store)]);
    expect(changed.code).toBe(0);
    expect((await workPackageFile(store, "WP-001")).brief).toBe("Build A again.\n\nWith a second paragraph.");
  });

  it("refuses both --brief and --brief-file, and writes no event [TEST-416]", async () => {
    const store = await newStore();
    await workPackages(store, 1);
    const file = path.join(path.dirname(store.eventsRoot), "brief.md");
    await writeFile(file, "From the file.");
    const before = await eventFiles(store);

    const created = await run(createWorkPackageCommand, ["--name", "B", "--brief", "Build B.", "--brief-file", file, ...optionsFor(store)]);
    expect(created.code).toBe(1);
    expect(created.err).toContain("Give only one of --brief and --brief-file.");

    const changed = await run(changeWorkPackageCommand, ["--work-package", "WP-001", "--brief", "New.", "--brief-file", file, ...optionsFor(store)]);
    expect(changed.code).toBe(1);
    expect(changed.err).toContain("Give only one of --brief and --brief-file.");

    const neither = await run(createWorkPackageCommand, ["--name", "B", ...optionsFor(store)]);
    expect(neither.code).toBe(1);
    expect(neither.err).toContain("Missing required argument --brief, or --brief-file");

    expect(await eventFiles(store)).toEqual(before);
  });
});
