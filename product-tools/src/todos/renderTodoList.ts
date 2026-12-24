// SPDX-License-Identifier: GPL-3.0-or-later
import type { Todo } from "./replayTodos.js";
import type { TodoStatus } from "./statuses.js";

const SECTIONS: Array<[TodoStatus, string]> = [
  ["open", "Open"],
  ["done", "Done"],
  ["dropped", "Dropped"],
];

/** How many levels a heading in a todo's body moves down, so it sits beneath the todo's own heading. */
const BODY_HEADING_SHIFT = 3;

/**
 * The generated todo list: a header saying it is generated, then the open,
 * done and dropped todos, each as a heading of its id and title followed by its
 * body. Always ends with one line break, and uses LF line endings.
 */
export function renderTodoList(todos: Todo[], todoEventsFolder: string): string {
  const lines = [
    `<!-- Generated from /${todoEventsFolder}. -->`,
    "<!-- Do not edit directly. -->",
    "<!-- To change this file, use the todo commands, such as add-todo. -->",
    "# Todo list",
  ];
  for (const [status, heading] of SECTIONS) {
    const inSection = todos.filter((todo) => todo.status === status);
    lines.push("", `## ${heading} (${inSection.length})`);
    if (inSection.length === 0) {
      lines.push("", "None.");
    }
    for (const todo of inSection) {
      lines.push("", `### ${todo.id} ${todo.title.trim()}`);
      if (todo.body !== undefined) {
        lines.push("", ...shiftHeadings(todo.body.replace(/\r\n?/g, "\n").trim()).split("\n"));
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Moves each Markdown heading in a body down by BODY_HEADING_SHIFT levels, to at most level six, leaving code blocks alone. */
function shiftHeadings(body: string): string {
  let fence: string | undefined;
  return body
    .split("\n")
    .map((line) => {
      const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (opening) {
        if (fence === undefined) {
          fence = opening[1][0];
        } else if (opening[1][0] === fence) {
          fence = undefined;
        }
        return line;
      }
      if (fence !== undefined) {
        return line;
      }
      const heading = /^( {0,3})(#{1,6})(\s.*|)$/.exec(line);
      return heading ? `${heading[1]}${"#".repeat(Math.min(6, heading[2].length + BODY_HEADING_SHIFT))}${heading[3]}` : line;
    })
    .join("\n");
}
