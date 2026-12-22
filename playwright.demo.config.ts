import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
const demoName = process.env.LEADSITE_DEMO_NAME ??= `demo-release-${randomUUID()}`;
export default defineConfig({
  testDir: "./tests/release-demo", workers: 1, timeout: 240_000, reporter: "list",
  use: { baseURL: "http://127.0.0.1:3235" },
  webServer: {
    command: "npm run demo", url: "http://127.0.0.1:3235", reuseExistingServer: false, timeout: 120_000,
    env: { PORT: "3235", LEADSITE_NO_BROWSER: "1", LEADSITE_DEMO_NAME: demoName },
  },
});

