import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "jsdom", pool: "vmThreads", setupFiles: ["web/src/test-attentes.js"], testTimeout: 10000, include: ["web/src/**/*.test.js", "web/guide/**/*.test.js"] },
});
