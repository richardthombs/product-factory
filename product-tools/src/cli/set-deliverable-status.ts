#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { setDeliverableStatusCommand } from "./deliverableCommands.js";

export const command = setDeliverableStatusCommand;

runIfMain(import.meta.url, command);
