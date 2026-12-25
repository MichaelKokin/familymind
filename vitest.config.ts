import { defineConfig } from "vitest/config";
export default defineConfig({
  // Process/filesystem integration tests also run on small clean-install machines.
  test: { include: ["tests/**/*.test.ts"], environment: "node", maxWorkers: 2, testTimeout: 30_000 },
});
