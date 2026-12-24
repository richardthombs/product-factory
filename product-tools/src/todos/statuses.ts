// SPDX-License-Identifier: GPL-3.0-or-later

/** Where a todo is: still to do, done, or dropped without being done. */
export const TODO_STATUSES = ["open", "done", "dropped"] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

export type TodoStatusMove = {
  /** The status a todo must be in. */
  from: TodoStatus;
  /** The status it moves to. */
  to: TodoStatus;
  /** What the move does, as in "complete TODO-001". */
  verb: string;
  /** The command that makes the move. */
  command: string;
};

/** Each event that moves a todo between statuses, and the only status it moves from. */
export const TODO_STATUS_MOVES = {
  TodoCompleted: { from: "open", to: "done", verb: "complete", command: "complete-todo" },
  TodoReopened: { from: "done", to: "open", verb: "reopen", command: "reopen-todo" },
  TodoDropped: { from: "open", to: "dropped", verb: "drop", command: "drop-todo" },
  TodoRecovered: { from: "dropped", to: "open", verb: "recover", command: "recover-todo" },
} as const satisfies Record<string, TodoStatusMove>;

export type TodoStatusEventType = keyof typeof TODO_STATUS_MOVES;

export function isStatusEventType(type: string): type is TodoStatusEventType {
  return Object.hasOwn(TODO_STATUS_MOVES, type);
}

/** Why a todo cannot make a move, in words a person can act on. */
export function statusMoveRefusal(todoId: string, status: TodoStatus, move: TodoStatusMove): string {
  return `Cannot ${move.verb} ${todoId}: it is ${status}, and only ${article(move.from)} ${move.from} todo can be ${pastTense(move.verb)}.`;
}

function article(word: string): string {
  return /^[aeiou]/.test(word) ? "an" : "a";
}

function pastTense(verb: string): string {
  return verb === "drop" ? "dropped" : verb.endsWith("e") ? `${verb}d` : `${verb}ed`;
}
