import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Used by the review server (product-ui/src/server/reviewServer.ts), which runs
// Vite in middleware mode so the API and the UI share one port.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
