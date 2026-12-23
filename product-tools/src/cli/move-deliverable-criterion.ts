#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { moveDeliverableCriterionCommand } from "./deliverableCommands.js";

export const command = moveDeliverableCriterionCommand;

runIfMain(import.meta.url, command);
