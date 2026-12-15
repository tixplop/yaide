import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: { alias: { "evolutions:liste": resolve("web/src/evolutions-liste-test.js") } },
  // Borne la mémoire gardée par chaque worker vmThreads (sinon Vitest occupe près de 5 Go).
  test: { poolOptions: { vmThreads: { memoryLimit: "700MB" } }, environment: "jsdom", pool: "vmThreads", setupFiles: ["web/src/test-attentes.js"], testTimeout: 10000, include: ["web/src/**/*.test.js", "web/guide/**/*.test.js"] },
});
