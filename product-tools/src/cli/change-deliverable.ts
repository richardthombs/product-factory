#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { changeDeliverableCommand } from "./deliverableCommands.js";

export const command = changeDeliverableCommand;

runIfMain(import.meta.url, command);
