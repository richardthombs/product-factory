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
    // Packs the package once, before any test, for the tests that install it.
    globalSetup: ["product-tools/tests/setup/packPackage.ts"],
    // Every Git command a test runs (Git reads these variables as configuration) keeps Windows'
    // line-ending conversion but does not warn about it. Tests write files with LF endings, and
    // Git for Windows would otherwise print "LF will be replaced by CRLF" for each one it adds.
    env: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.safecrlf",
      GIT_CONFIG_VALUE_0: "false",
    },
    // Tests marked with [TEST-nnn] report their results to test-events/ (git-ignored).
    reporters: ["default", new ProductTestReporter()],
  },
});
