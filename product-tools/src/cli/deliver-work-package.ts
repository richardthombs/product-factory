#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { deliverWorkPackageCommand } from "./deliverableCommands.js";

export const command = deliverWorkPackageCommand;

runIfMain(import.meta.url, command);
