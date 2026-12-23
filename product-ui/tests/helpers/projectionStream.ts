import { expect } from "vitest";
import type { ProjectionResponse } from "../../src/contract/projectionViewModel.js";
import { PROJECTION_STREAM_EVENT, PROJECTION_STREAM_PATH } from "../../src/server/reviewServer.js";

export type Stream = {
  received: ProjectionResponse[];
  /** Waits for a pushed projection that satisfies the predicate, and returns it. */
  next(predicate: (response: ProjectionResponse) => boolean, timeoutMs?: number): Promise<ProjectionResponse>;
};

/** Reads the server-sent events stream the review page listens to, until the cleanup passed to onCleanup runs. */
export async function openStream(server: { url: string }, onCleanup: (cleanup: () => void) => void): Promise<Stream> {
  const controller = new AbortController();
  const response = await fetch(new URL(PROJECTION_STREAM_PATH, server.url), { signal: controller.signal });
  expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/);
  const received: ProjectionResponse[] = [];
  const waiters = new Set<() => void>();
  onCleanup(() => controller.abort());

  void (async () => {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffered = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffered += value;
        let end = buffered.indexOf("\n\n");
        while (end >= 0) {
          const block = buffered.slice(0, end);
          buffered = buffered.slice(end + 2);
          const lines = block.split("\n");
          if (lines.includes(`event: ${PROJECTION_STREAM_EVENT}`)) {
            const data = lines.filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
            received.push(JSON.parse(data) as ProjectionResponse);
            waiters.forEach((wake) => wake());
          }
          end = buffered.indexOf("\n\n");
        }
      }
    } catch {
      // Aborted when the test finishes.
    }
  })();

  return {
    received,
    next(predicate, timeoutMs = 2000) {
      return new Promise((resolve, reject) => {
        const check = () => {
          const match = received.find(predicate);
          if (match) {
            waiters.delete(check);
            clearTimeout(timer);
            resolve(match);
          }
        };
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`No matching projection within ${timeoutMs}ms; received ${received.length}`));
        }, timeoutMs);
        waiters.add(check);
        check();
      });
    },
  };
}
