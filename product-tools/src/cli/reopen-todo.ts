#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { reopenTodoCommand } from "./todoCommands.js";

export const command = reopenTodoCommand;

runIfMain(import.meta.url, command);
