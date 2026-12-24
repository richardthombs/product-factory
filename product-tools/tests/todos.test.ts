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
import { addTodo, changeTodo, moveTodo, type TodoPlaces } from "../src/todos/todoCommands.js";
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

async function todoEvents(root: string) {
  const { events, errors } = await validateTodoEvents(path.join(root, "todo-events"));
  expect(errors).toEqual([]);
  return events;
}

async function todoNamed(root: string, id: string): Promise<Todo> {
  return replayTodos(await todoEvents(root)).find((todo) => todo.id === id)!;
}

describe("change-todo", () => {
  it("records only a new title when only the title changes [TEST-509]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Old title", body: "Keep this body." });

    const run = await runTool("change-todo", ["--todo", "TODO-001", "--title", "New title"], root);
    expect(run.code, run.stderr).toBe(0);

    const events = await todoEvents(root);
    expect(events).toHaveLength(2);
    expect(events[1].event.type).toBe("TodoChanged");
    expect(events[1].event.payload).toEqual({ todo_id: "TODO-001", title: "New title" });
    expect(await todoNamed(root, "TODO-001")).toMatchObject({ title: "New title", body: "Keep this body.", status: "open" });
  });

  it("removes a todo's body [TEST-510]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "With a body", body: "Some detail." });

    const run = await runTool("change-todo", ["--todo", "TODO-001", "--no-body"], root);
    expect(run.code, run.stderr).toBe(0);

    const todo = await todoNamed(root, "TODO-001");
    expect(todo.title).toBe("With a body");
    expect(todo).not.toHaveProperty("body");
    expect(await readFile(path.join(root, "TODO.md"), "utf8")).not.toContain("Some detail.");
  });

  it("refuses values that match the todo's current ones, writing no event [TEST-511]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Same", body: "Same body." });

    const run = await runTool("change-todo", ["--todo", "TODO-001", "--title", "Same", "--body", "Same body."], root);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("Nothing would change: TODO-001 already has that title and body.");
    await expect(changeTodo({ ...places(root), todoId: "TODO-001", title: "Same" })).rejects.toThrow("Nothing would change");
    expect(await todoEvents(root)).toHaveLength(1);
  });
});

describe("todo statuses", () => {
  it("completes an open todo [TEST-512]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Finish me" });
    const run = await runTool("complete-todo", ["--todo", "TODO-001"], root);
    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout).toContain("TODO-001 is now done.");
    expect((await todoEvents(root)).map(({ event }) => event.type)).toEqual(["TodoAdded", "TodoCompleted"]);
    expect((await todoNamed(root, "TODO-001")).status).toBe("done");
  });

  it("reopens a done todo [TEST-513]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Not finished after all" });
    await moveTodo("TodoCompleted", { ...places(root), todoId: "TODO-001" });
    const run = await runTool("reopen-todo", ["--todo", "TODO-001"], root);
    expect(run.code, run.stderr).toBe(0);
    expect((await todoEvents(root)).map(({ event }) => event.type)).toEqual(["TodoAdded", "TodoCompleted", "TodoReopened"]);
    expect((await todoNamed(root, "TODO-001")).status).toBe("open");
  });

  it("drops an open todo [TEST-514]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Not needed" });
    const run = await runTool("drop-todo", ["--todo", "TODO-001"], root);
    expect(run.code, run.stderr).toBe(0);
    expect((await todoEvents(root)).map(({ event }) => event.type)).toEqual(["TodoAdded", "TodoDropped"]);
    expect((await todoNamed(root, "TODO-001")).status).toBe("dropped");
  });

  it("recovers a dropped todo [TEST-515]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Needed after all" });
    await moveTodo("TodoDropped", { ...places(root), todoId: "TODO-001" });
    const run = await runTool("recover-todo", ["--todo", "TODO-001"], root);
    expect(run.code, run.stderr).toBe(0);
    expect((await todoEvents(root)).map(({ event }) => event.type)).toEqual(["TodoAdded", "TodoDropped", "TodoRecovered"]);
    expect((await todoNamed(root, "TODO-001")).status).toBe("open");
  });

  it("refuses a todo in any status a command does not start from, naming its status, writing no event [TEST-516]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Open" });
    await addTodo({ ...places(root), title: "Done" });
    await addTodo({ ...places(root), title: "Dropped" });
    await moveTodo("TodoCompleted", { ...places(root), todoId: "TODO-002" });
    await moveTodo("TodoDropped", { ...places(root), todoId: "TODO-003" });
    const before = (await todoEvents(root)).length;

    const refusals: Array<[string, string, string]> = [
      ["complete-todo", "TODO-002", "Cannot complete TODO-002: it is done, and only an open todo can be completed."],
      ["complete-todo", "TODO-003", "Cannot complete TODO-003: it is dropped, and only an open todo can be completed."],
      ["reopen-todo", "TODO-001", "Cannot reopen TODO-001: it is open, and only a done todo can be reopened."],
      ["reopen-todo", "TODO-003", "Cannot reopen TODO-003: it is dropped, and only a done todo can be reopened."],
      ["drop-todo", "TODO-002", "Cannot drop TODO-002: it is done, and only an open todo can be dropped."],
      ["drop-todo", "TODO-003", "Cannot drop TODO-003: it is dropped, and only an open todo can be dropped."],
      ["recover-todo", "TODO-001", "Cannot recover TODO-001: it is open, and only a dropped todo can be recovered."],
      ["recover-todo", "TODO-002", "Cannot recover TODO-002: it is done, and only a dropped todo can be recovered."],
    ];
    const types = { "complete-todo": "TodoCompleted", "reopen-todo": "TodoReopened", "drop-todo": "TodoDropped", "recover-todo": "TodoRecovered" } as const;
    for (const [command, todoId, message] of refusals) {
      await expect(moveTodo(types[command as keyof typeof types], { ...places(root), todoId }), command).rejects.toThrow(message);
    }
    const run = await runTool("reopen-todo", ["--todo", "TODO-001"], root);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("Cannot reopen TODO-001: it is open");

    expect(await todoEvents(root)).toHaveLength(before);
  });

  it("fails check on a todo event that breaks a status rule, naming the event [TEST-517]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Open", occurredAt: "2026-07-01T10:00:00.000Z" });
    await commitAll(root, "Add a todo");
    // A todo reopened while open, as a hand-made event would do.
    const file = path.join(root, "todo-events", "2026", "07", "01", "EVT-20260701-0002-todo-reopened.yaml");
    await writeFile(file, YAML.stringify({ format_version: 1, id: "EVT-20260701-0002", type: "TodoReopened", occurred_at: "2026-07-01T10:05:00.000Z", actor: { type: "human", id: "someone" }, payload: { todo_id: "TODO-001" } }), "utf8");
    await commitAll(root, "Break a rule");

    const run = await runCli("product-tools/src/cli/check.ts", ["--base", "main"], root);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("Check failed: the todo events are not valid.");
    expect(run.stderr).toContain("todo-events/2026/07/01/EVT-20260701-0002-todo-reopened.yaml: EVT-20260701-0002 breaks a status rule. Cannot reopen TODO-001: it is open");
  });
});

describe("list-todos", () => {
  it("lists only open todos, and every todo with its status with --all [TEST-518]", async () => {
    const root = await repository();
    await addTodo({ ...places(root), title: "Still to do" });
    await addTodo({ ...places(root), title: "Finished" });
    await addTodo({ ...places(root), title: "Not needed" });
    await moveTodo("TodoCompleted", { ...places(root), todoId: "TODO-002" });
    await moveTodo("TodoDropped", { ...places(root), todoId: "TODO-003" });

    const open = await runTool("list-todos", [], root);
    expect(open.code, open.stderr).toBe(0);
    expect(open.stdout.trim().split(/\r?\n/)).toEqual(["TODO-001 [open] Still to do"]);

    const all = await runTool("list-todos", ["--all"], root);
    expect(all.code, all.stderr).toBe(0);
    expect(all.stdout.trim().split(/\r?\n/)).toEqual(["TODO-001 [open] Still to do", "TODO-002 [done] Finished", "TODO-003 [dropped] Not needed"]);
  });
});

describe("line-ending rules for todos", () => {
  it("keep the todo events folder and TODO.md with LF line endings, where they are by default and where the configuration moves them [TEST-534]", async () => {
    const eol = async (root: string, files: string[]) => {
      const { stdout } = await execFileAsync("git", ["check-attr", "eol", "--", ...files], { cwd: root });
      return stdout.trim().split(/\r?\n/);
    };

    const root = await repository();
    expect(await readFile(path.join(root, ".gitattributes"), "utf8")).toContain("/todo-events/** text eol=lf\n/TODO.md text eol=lf\n");
    expect(await eol(root, ["todo-events/2026/07/01/EVT-20260701-0001-todo-added.yaml", "TODO.md"])).toEqual([
      "todo-events/2026/07/01/EVT-20260701-0001-todo-added.yaml: eol: lf",
      "TODO.md: eol: lf",
    ]);

    const moved = await mkdtemp(path.join(os.tmpdir(), "todos-"));
    tempDirs.push(moved);
    await git(moved, ["init", "-q", "-b", "main"]);
    await writeFile(path.join(moved, "product-factory.config.json"), JSON.stringify({ folders: { todoEvents: "notes/todos" }, files: { todoList: "notes/TODO-LIST.md" } }), "utf8");
    await init({ cwd: moved });
    expect(await eol(moved, ["notes/todos/x.yaml", "notes/TODO-LIST.md", "TODO.md"])).toEqual([
      "notes/todos/x.yaml: eol: lf",
      "notes/TODO-LIST.md: eol: lf",
      "TODO.md: eol: unspecified",
    ]);
  });
});
