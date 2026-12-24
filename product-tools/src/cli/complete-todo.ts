#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { completeTodoCommand } from "./todoCommands.js";

export const command = completeTodoCommand;

runIfMain(import.meta.url, command);
