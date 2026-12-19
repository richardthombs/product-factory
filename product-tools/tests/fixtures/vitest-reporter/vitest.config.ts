import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { ProductTestReporter } from "../../../src/testResults/vitestReporter.js";

// Used by vitestReporter.test.ts, which runs this configuration in a separate
// vitest process with PRODUCT_TEST_EVENTS_DIR pointing at a temporary folder.
export default defineConfig({
  test: {
    root: fileURLToPath(new URL(".", import.meta.url)),
    include: ["sample.fixture.ts"],
    reporters: [new ProductTestReporter()],
  },
});
