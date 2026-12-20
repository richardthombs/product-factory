#!/usr/bin/env node
import path from "node:path";
import { eventsFolder } from "../../../product-tools/src/cli/folders.js";
import { DEFAULT_REVIEW_HOST, DEFAULT_REVIEW_PORT, startReviewServer } from "./reviewServer.js";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  // The events folder of the repository containing the current folder, unless --events-root is given.
  const eventsRoot = eventsFolder(args["events-root"]);
  const port = args.port ? Number.parseInt(args.port, 10) : DEFAULT_REVIEW_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid --port '${args.port}'`);
  }

  const server = await startReviewServer({
    eventsRoot,
    testEventsDir: args["test-events-dir"] ? path.resolve(process.cwd(), args["test-events-dir"]) : undefined,
    port,
    host: args.host ?? DEFAULT_REVIEW_HOST,
  });

  console.log(`Product model review UI running at ${server.url}`);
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

function parseArgs(argv: string[]): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument '${token}'. Expected flags like --port 5180`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${token}`);
    }
    parsed[token.slice(2)] = value;
    index += 1;
  }
  return parsed;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
