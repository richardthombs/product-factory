#!/usr/bin/env node
import { runFetchTestResults } from "../commands/fetchTestResults.js";

// Copies test runs from the sources listed in product-factory.config.json into test-events.
runFetchTestResults(process.argv.slice(2))
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
