#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { moveDeliverableCommand } from "./deliverableCommands.js";

export const command = moveDeliverableCommand;

runIfMain(import.meta.url, command);
