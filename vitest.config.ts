import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Several suites create temporary Git repositories and spawn `git` and `tsx`
    // child processes. On Windows these regularly exceed vitest's 5s default.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
