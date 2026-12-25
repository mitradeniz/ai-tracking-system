import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    environment: "node",
    // No test asks the AI programs installed on this computer for anything: they answer in seconds, or not at all.
    env: { AITRACK_NO_PROVIDERS: "1" },
  },
});
