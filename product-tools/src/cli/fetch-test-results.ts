#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineCommand, runIfMain } from "./args.js";
import { runFetchTestResults } from "../commands/fetchTestResults.js";

// Copies test runs from the sources listed in product-factory.config.json into test-events.
export const command = defineCommand({
  name: "fetch-test-results",
  summary: "Copy test runs from the sources in product-factory.config.json into the test events folder.",
  options: [
    { name: "events-root", value: "FOLDER", description: "The product events folder, which identifies the repository. Defaults to the configured one." },
    { name: "test-events-dir", value: "FOLDER", description: "The test events folder. Defaults to PRODUCT_TEST_EVENTS_DIR or the configured one." },
  ],
  run: async (args) => {
    const argv = (["events-root", "test-events-dir"] as const).flatMap((name) => (args[name] ? [`--${name}`, args[name][0]] : []));
    return runFetchTestResults(argv);
  },
});

runIfMain(import.meta.url, command);
