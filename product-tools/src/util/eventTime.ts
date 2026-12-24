// SPDX-License-Identifier: GPL-3.0-or-later
/** Anything with a timestamp: a loaded product event or todo event. */
type WithOccurredAt = { event: { occurred_at: string } };

// Product event timestamps are always UTC instants written with a trailing Z,
// such as 2026-06-01T09:00:00.000Z. Mixing time zones would break replay order.
const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export const UTC_TIMESTAMP_EXAMPLE = "2026-06-01T09:00:00.000Z";

export function isUtcTimestamp(value: string): boolean {
  return UTC_TIMESTAMP_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

export function assertUtcTimestamp(value: string): void {
  if (!isUtcTimestamp(value)) {
    throw new Error(
      `Invalid occurred_at value '${value}': expected a UTC timestamp ending in Z, such as ${UTC_TIMESTAMP_EXAMPLE}`,
    );
  }
}

/** Compares two UTC timestamps as points in time, regardless of how many fractional digits they have. */
export function compareTimestamps(a: string, b: string): number {
  return Math.sign(Date.parse(a) - Date.parse(b));
}

/**
 * Chooses the timestamp for the events a command is about to write.
 *
 * - An explicit value (from --occurred-at) is used unchanged, but must be UTC.
 * - Otherwise the current time is used, but never earlier than the latest
 *   event already in the store. Clock skew or future-dated history therefore
 *   cannot place new events before existing ones.
 *
 * Every event written by one command shares this single timestamp; their
 * order comes from their sequentially allocated event ids.
 */
export function allocateOccurredAt(
  existingEvents: WithOccurredAt[],
  requested?: string,
  now: Date = new Date(),
): string {
  if (requested !== undefined) {
    assertUtcTimestamp(requested);
    return requested;
  }

  const current = now.toISOString();
  const latest = latestOccurredAt(existingEvents);
  return latest !== undefined && compareTimestamps(latest, current) > 0 ? latest : current;
}

export function latestOccurredAt(events: WithOccurredAt[]): string | undefined {
  let latest: string | undefined;
  for (const { event } of events) {
    if (latest === undefined || compareTimestamps(event.occurred_at, latest) > 0) {
      latest = event.occurred_at;
    }
  }
  return latest;
}
