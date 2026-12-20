/**
 * Runs a review server in its own process, as a second `npm run review-ui` would.
 * Usage: node --import tsx reviewServerProcess.ts <eventsRoot>
 *
 * Prints one JSON line, { "url": ..., "role": ... }, once the server is ready,
 * and stops when its standard input closes.
 */
import { startReviewServer } from "../../src/server/reviewServer.js";

const eventsRoot = process.argv[2];
if (!eventsRoot) {
  throw new Error("Usage: reviewServerProcess.ts <eventsRoot>");
}

const server = await startReviewServer({ eventsRoot, port: 0, serveUi: false });
process.stdout.write(`${JSON.stringify({ url: server.url, role: server.notificationRole() })}\n`);

// The parent closes standard input to stop the server; this works the same way on every platform.
process.stdin.resume();
process.stdin.on("close", () => {
  void server.close().finally(() => process.exit(0));
});
