import { defineConfig } from "vitest/config";

// Unit tests for the pure rule modules (cleanup modes, nudges, outline flags,
// privacy masking, learning). Kept apart from the app's Vite config.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
