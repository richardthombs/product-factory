import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { ProductTestReporter } from "./product-tools/src/testResults/vitestReporter.js";

export default defineConfig({
  plugins: [react()],
  test: {
    // Several suites create temporary Git repositories and spawn `git` and `tsx`
    // child processes. On Windows these regularly exceed vitest's 5s default.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Tests marked with [TEST-nnn] report their results to test-events/ (git-ignored).
    reporters: ["default", new ProductTestReporter()],
  },
});
