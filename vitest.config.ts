import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    // Use jsdom so tests can set global properties like chrome.storage
    environment: "node",
    // Glob for test files
    include: ["src/**/__tests__/**/*.test.ts"],
    // Global describe/it/expect without explicit imports
    globals: true,
    // Coverage (optional, run via `npm run test:coverage`)
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/__tests__/**",
        "src/**/index.ts",
        "src/background/**",
        "src/content/**",
        "src/options/**",
      ],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
