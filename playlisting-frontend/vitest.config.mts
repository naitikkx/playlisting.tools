import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests for the pure rules (no browser, no network, no database).
// Run with `npm test`. Tests may sit in tests/ or next to the file they cover.
export default defineConfig({
  // Same "@/..." shortcut as tsconfig.json, so tests can import app modules
  // exactly the way the app does.
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["{tests,utils}/**/*.test.ts"],
  },
});
