import { expect, it } from "vitest";

// Sample tests for vitestReporter.test.ts. Several of them fail on purpose.

it("passes [TEST-901]", () => {
  expect(1 + 1).toBe(2);
});

it("fails an assertion [TEST-902]", () => {
  expect(1 + 1).toBe(3);
});

it("throws [TEST-907]", () => {
  throw new Error("kaboom");
});

it("implements two scenarios [TEST-903] [TEST-906]", () => {
  expect(true).toBe(true);
});

let attempts = 0;
it("passes only on retry [TEST-904]", { retry: 2 }, () => {
  attempts += 1;
  if (attempts < 2) {
    throw new Error("first attempt fails");
  }
});

it.skip("is skipped [TEST-905]", () => {
  expect(true).toBe(false);
});

it("has no TEST marker", () => {
  expect(true).toBe(true);
});
