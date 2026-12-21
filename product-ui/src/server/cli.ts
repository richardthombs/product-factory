#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import path from "node:path";
import { defineCommand, runIfMain, singleArg, UsageError, type ParsedArgs } from "../../../product-tools/src/cli/args.js";
import { eventsFolder } from "../../../product-tools/src/cli/folders.js";
import { DEFAULT_REVIEW_HOST, DEFAULT_REVIEW_PORT, startReviewServer } from "./reviewServer.js";

async function main(args: ParsedArgs): Promise<void> {
  // The events folder of the repository containing the current folder, unless --events-root is given.
  const eventsRoot = eventsFolder(singleArg(args, "events-root"));
  const portArg = singleArg(args, "port");
  const port = portArg ? Number(portArg) : DEFAULT_REVIEW_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new UsageError(`Invalid --port '${portArg}': give a whole number from 0 to 65535`);
  }
  const testEventsArg = singleArg(args, "test-events-dir");
  const modelArg = singleArg(args, "model-root");

  const server = await startReviewServer({
    eventsRoot,
    testEventsDir: testEventsArg ? path.resolve(process.cwd(), testEventsArg) : undefined,
    modelRoot: modelArg ? path.resolve(process.cwd(), modelArg) : undefined,
    port,
    host: singleArg(args, "host") ?? DEFAULT_REVIEW_HOST,
  });

  console.log(`Product model review UI running at ${server.url}`);
  console.log(`MCP server running at ${server.mcpUrl}`);
  if (!server.mcpChangesAllowed) {
    console.log("MCP offers only tools that read the product model, because this server is not listening on a loopback address.");
  }
  const role = server.notificationRole();
  console.log(
    role === "hub"
      ? "Live updates on: listening for product event and test run notifications."
      : role === "subscriber"
        ? "Live updates on: another review server already runs this repository's notification hub, so this one subscribes to it."
        : "Live updates off: use the Refresh button to see changes.",
  );
  console.log("Press Ctrl+C to stop.");

  const shutdown = () => {
    server.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

export const command = defineCommand({
  name: "review",
  summary: "Serve the review UI, which shows the product model and its test results and updates live.",
  options: [
    { name: "port", value: "PORT", description: `The port to serve on. Defaults to ${DEFAULT_REVIEW_PORT}; 0 picks a free one.` },
    { name: "host", value: "HOST", description: `The address to listen on. Defaults to ${DEFAULT_REVIEW_HOST}.` },
    { name: "events-root", value: "FOLDER", description: "The product events folder. Defaults to the configured one." },
    { name: "test-events-dir", value: "FOLDER", description: "The test events folder. Defaults to PRODUCT_TEST_EVENTS_DIR or the configured one." },
    { name: "model-root", value: "FOLDER", description: "The product model folder, which MCP tools that change the product rebuild. Defaults to the configured one." },
  ],
  run: main,
});

runIfMain(import.meta.url, command);
