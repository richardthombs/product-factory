#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { updateDeliverableCriterionCommand } from "./deliverableCommands.js";

export const command = updateDeliverableCriterionCommand;

runIfMain(import.meta.url, command);
