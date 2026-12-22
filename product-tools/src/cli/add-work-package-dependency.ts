#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { runIfMain } from "./args.js";
import { workPackageLinkCommand } from "./workPackageLinks.js";

export const command = workPackageLinkCommand("dependency", "add");

runIfMain(import.meta.url, command);
