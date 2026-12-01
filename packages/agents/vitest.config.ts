import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    exclude: ["src/__test__/structure-agent.test.ts", "**/node_modules/**", "**/dist/**"],
    environment: "node",
    testTimeout: 10_000,
  },
});
