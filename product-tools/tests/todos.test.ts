import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import YAML from "yaml";
import { createCapability } from "../src/commands/createCapability.js";
import { branchDelta } from "../src/delta/branchDelta.js";
import { init } from "../src/init/init.js";
import type { LoadedTodoEvent } from "../src/todos/events.js";
import { renderTodoList } from "../src/todos/renderTodoList.js";
import { replayTodos, type Todo } from "../src/todos/replayTodos.js";
import { addTodo, type TodoPlaces } from "../src/todos/todoCommands.js";
import { validateTodoEvents } from "../src/todos/validateTodoEvents.js";
import { listFilesRecursive } from "../src/util/fs.js";
import { runCli, runTool, snapshotFiles } from "./helpers/cli.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

async function commitAll(root: string, message: string): Promise<void> {
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", message]);
}

/** A temporary repository set up with init and a capability, on main, with everything committed. */
async function repository(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "todos-"));
  tempDirs.push(root);
  await git(root, ["init", "-q", "-b", "main"]);
  await git(root, ["config", "user.name", "Test User"]);
  await git(root, ["config", "user.email", "test@example.com"]);
  await git(root, ["config", "core.autocrlf", "false"]);
  await init({ cwd: root, name: "My product", description: "What it is for.", occurredAt: "2026-07-01T09:00:00.000Z" });
  await createCapability({ name: "Plan work", description: "Planning.", occurredAt: "2026-07-01T09:01:00.000Z", eventsRoot: path.join(root, "product-events"), modelRoot: path.join(root, "product-model") });
  await commitAll(root, "Set up Product Factory");
  return root;
}

function places(root: string): TodoPlaces {
  return { root, todoEventsRoot: path.join(root, "todo-events"), todoListFile: path.join(root, "TODO.md") };
}

async function todoEventFiles(folder: string): Promise<string[]> {
  return (await listFilesRecursive(folder).catch(() => [] as string[])).filter((file) => file.endsWith(".yaml"));
}

describe("the todo event store", () => {
  it("leaves the product model as it would be without todo events [TEST-504]", async () => {
    const root = await repository();
    const before = await snapshotFiles(path.join(root, "product-model"));

    await addTodo({ ...places(root), title: "Remember the release notes", occurredAt: "2026-07-01T10:00:00.000Z" });
    const rebuilt = await runTool("rebuild", [], root);
    expect(rebuilt.code, rebuilt.stderr).toBe(0);

    expect(await snapshotFiles(path.join(root, "product-model"))).toEqual(before);
    expect(await todoEventFiles(path.join(root, "todo-events"))).toHaveLength(1);
  });

  it("reports no product changes for a branch that adds only todo events [TEST-505]", async () => {
    const root = await repository();
    await git(root, ["switch", "-q", "-c", "reminders"]);
    await addTodo({ ...places(root), title: "Tidy the README", occurredAt: "2026-07-01T10:00:00.000Z" });
    await addTodo({ ...places(root), title: "Check the licences", occurredAt: "2026-07-01T10:01:00.000Z" });
    await commitAll(root, "Add todos");

    const report = await branchDelta({ baseBranch: "main", cwd: root });
    expect(report.branch_only_event_count).toBe(0);
    expect(Object.values(report.changed_entities).flatMap((changes) => Object.values(changes).flat())).toEqual([]);
  });

  it("writes todo events to the folder the configuration names [TEST-506]", async () => {
    const root = await repository();
    await writeFile(path.join(root, "product-factory.config.json"), JSON.stringify({ folders: { todoEvents: "notes/todo-history" } }), "utf8");

    const run = await runTool("add-todo", ["--title", "Somewhere else"], root);
    expect(run.code, run.stderr).toBe(0);

    expect(await todoEventFiles(path.join(root, "notes", "todo-history"))).toHaveLength(1);
    expect(await todoEventFiles(path.join(root, "todo-events"))).toHaveLength(0);
    expect(await readFile(path.join(root, "TODO.md"), "utf8")).toContain("<!-- Generated from /notes/todo-history. -->");
  });
});

describe("add-todo", () => {
  it("adds an open todo with the next TODO id, its title and its Markdown body [TEST-507]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "First", occurredAt: "2026-07-01T10:00:00.000Z" });
    const bodyFile = path.join(root, "body.md");
    await writeFile(bodyFile, "Some **detail**.\r\n\r\n- one\r\n- two\r\n", "utf8");

    const run = await runTool("add-todo", ["--title", "Write the guide", "--body-file", bodyFile, "--actor-type", "human", "--actor-id", "richard"], root);
    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout).toContain("- todo: TODO-002");

    const { events, errors } = await validateTodoEvents(path.join(root, "todo-events"));
    expect(errors).toEqual([]);
    expect(events).toHaveLength(2);
    const added = events[1].event;
    expect(added).toMatchObject({
      format_version: 1,
      type: "TodoAdded",
      actor: { type: "human", id: "richard" },
      payload: { todo_id: "TODO-002", title: "Write the guide", body: "Some **detail**.\n\n- one\n- two" },
    });
    expect(YAML.parse(await readFile(events[1].path, "utf8"))).toEqual(added);

    expect(replayTodos(events)[1]).toMatchObject({ id: "TODO-002", title: "Write the guide", body: "Some **detail**.\n\n- one\n- two", status: "open" });
  });

  it("refuses an empty or blank title and writes no event [TEST-508]", async () => {
    const root = await repository();
    const run = await runTool("add-todo", ["--title", "   "], root);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("A todo needs a title");
    await expect(addTodo({ ...places(root), title: "" })).rejects.toThrow("A todo needs a title");

    expect(await todoEventFiles(path.join(root, "todo-events"))).toEqual([]);
    await expect(readdir(path.join(root, "todo-events"))).rejects.toThrow();
    await expect(readFile(path.join(root, "TODO.md"), "utf8")).rejects.toThrow();
  });
});

describe("the todo projection", () => {
  it("gives the same todo list however the events are ordered [TEST-519]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "One", body: "First body", occurredAt: "2026-07-01T10:00:00.000Z" });
    await addTodo({ ...places(root), title: "Two", occurredAt: "2026-07-01T10:00:00.000Z" });
    await addTodo({ ...places(root), title: "Three", occurredAt: "2026-07-01T11:00:00.000Z" });
    const { events } = await validateTodoEvents(path.join(root, "todo-events"));

    const forwards = replayTodos(events);
    const backwards = replayTodos([...events].reverse() as LoadedTodoEvent[]);
    expect(backwards).toEqual(forwards);
    expect(forwards).toEqual([
      { id: "TODO-001", title: "One", body: "First body", status: "open", addedAt: "2026-07-01T10:00:00.000Z", changedAt: "2026-07-01T10:00:00.000Z", lastEventId: "EVT-20260701-0001" },
      { id: "TODO-002", title: "Two", status: "open", addedAt: "2026-07-01T10:00:00.000Z", changedAt: "2026-07-01T10:00:00.000Z", lastEventId: "EVT-20260701-0002" },
      { id: "TODO-003", title: "Three", status: "open", addedAt: "2026-07-01T11:00:00.000Z", changedAt: "2026-07-01T11:00:00.000Z", lastEventId: "EVT-20260701-0003" },
    ]);
  });
});

describe("TODO.md", () => {
  it("puts each todo, with its body beneath its heading, in the section for its status [TEST-520]", () => {
    const todo = (id: string, title: string, status: Todo["status"], body?: string): Todo => ({
      id,
      title,
      status,
      ...(body ? { body } : {}),
      addedAt: "2026-07-01T10:00:00.000Z",
      changedAt: "2026-07-01T10:00:00.000Z",
      lastEventId: "EVT-20260701-0001",
    });
    const text = renderTodoList(
      [
        todo("TODO-001", "Open one", "open", "# Why\n\nBecause.\n\n```\n# not a heading\n```"),
        todo("TODO-002", "Finished", "done"),
        todo("TODO-003", "Not needed", "dropped", "Overtaken."),
        todo("TODO-004", "Open two", "open"),
      ],
      "todo-events",
    );

    expect(text).toBe(
      [
        "<!-- Generated from /todo-events. -->",
        "<!-- Do not edit directly. -->",
        "<!-- To change this file, use the todo commands, such as add-todo. -->",
        "# Todo list",
        "",
        "## Open (2)",
        "",
        "### TODO-001 Open one",
        "",
        "#### Why",
        "",
        "Because.",
        "",
        "```",
        "# not a heading",
        "```",
        "",
        "### TODO-004 Open two",
        "",
        "## Done (1)",
        "",
        "### TODO-002 Finished",
        "",
        "## Dropped (1)",
        "",
        "### TODO-003 Not needed",
        "",
        "Overtaken.",
        "",
      ].join("\n"),
    );
  });

  it("fails check when the committed TODO.md does not match the todo events, and passes once rebuilt [TEST-521]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Keep me", occurredAt: "2026-07-01T10:00:00.000Z" });
    await commitAll(root, "Add a todo");
    const check = () => runCli("product-tools/src/cli/check.ts", ["--base", "main"], root);

    const clean = await check();
    expect(clean.code, clean.stderr).toBe(0);
    expect(clean.stdout).toContain("Passed: committed todo list is up to date.");

    // The list edited by hand, and committed.
    await writeFile(path.join(root, "TODO.md"), "# My own list\n", "utf8");
    await commitAll(root, "Edit the todo list");
    const stale = await check();
    expect(stale.code).not.toBe(0);
    expect(stale.stderr).toContain("Check failed: the committed todo list is out of date.");
    expect(stale.stderr).toContain("TODO.md differs from what the todo events project to");

    const rebuilt = await runTool("rebuild", [], root);
    expect(rebuilt.code, rebuilt.stderr).toBe(0);
    expect(rebuilt.stdout).toContain("- todos: 1");
    await commitAll(root, "Rebuild");
    const fixed = await check();
    expect(fixed.code, fixed.stderr).toBe(0);
  });
});
