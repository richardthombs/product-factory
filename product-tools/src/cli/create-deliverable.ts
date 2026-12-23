#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { createDeliverableCommand } from "./deliverableCommands.js";

export const command = createDeliverableCommand;

runIfMain(import.meta.url, command);
