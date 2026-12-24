#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { dropTodoCommand } from "./todoCommands.js";

export const command = dropTodoCommand;

runIfMain(import.meta.url, command);
