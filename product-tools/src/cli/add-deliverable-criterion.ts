#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { addDeliverableCriterionCommand } from "./deliverableCommands.js";

export const command = addDeliverableCriterionCommand;

runIfMain(import.meta.url, command);
