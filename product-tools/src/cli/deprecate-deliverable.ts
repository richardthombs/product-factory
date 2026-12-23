#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { deprecateDeliverableCommand } from "./deliverableCommands.js";

export const command = deprecateDeliverableCommand;

runIfMain(import.meta.url, command);
