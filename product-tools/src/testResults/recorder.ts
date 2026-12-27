// SPDX-License-Identifier: GPL-3.0-or-later
// The recording surface for test runners of any framework, exported as
// "@richardthombs/product-factory/recorder". It writes the same events the
// vitest reporter writes, to the same folder and format, and imports nothing
// from vitest: a repository without vitest installed can record its own runs.
export { TestRunWriter, resolveTestEventsDir } from "./writer.js";
export type { FinishTestOptions, GitContext, StartTestRunOptions } from "./writer.js";
export type { TestRunPlatform, TestRunSource, TestStatus } from "./events.js";
export { TEST_ID_MARKER, TEST_ID_PATTERN, markedTestIds } from "./recording.js";