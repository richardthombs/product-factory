#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { changeTodoCommand } from "./todoCommands.js";

export const command = changeTodoCommand;

runIfMain(import.meta.url, command);
