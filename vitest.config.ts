import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    // Several suites create temporary Git repositories and spawn `git` and `tsx`
    // child processes. On Windows these regularly exceed vitest's 5s default.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
