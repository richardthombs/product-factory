#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { recoverTodoCommand } from "./todoCommands.js";

export const command = recoverTodoCommand;

runIfMain(import.meta.url, command);
