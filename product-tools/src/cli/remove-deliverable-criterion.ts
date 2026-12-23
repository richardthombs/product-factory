#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { removeDeliverableCriterionCommand } from "./deliverableCommands.js";

export const command = removeDeliverableCriterionCommand;

runIfMain(import.meta.url, command);
