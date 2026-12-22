import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const testDataDirectory = process.env.LEADSITE_E2E_DATA_DIR ??= join(tmpdir(), `leadsite-e2e-${randomUUID()}`);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3211",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: "npm start",
    url: "http://127.0.0.1:3211",
    reuseExistingServer: false,
    timeout: 120_000,
    env: { PORT: "3211", LEADSITE_DATA_DIR: testDataDirectory },
  },
});

