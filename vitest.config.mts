import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const rootDirectory = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: { "@": rootDirectory },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: [
        "lib/analysis/**/*.ts",
        "lib/providers/**/*parser*.ts",
        "lib/scoring/**/*.ts",
        "lib/proposals/**/*.ts",
        "lib/security/**/*.ts",
        "lib/site-engineer/render.ts",
        "lib/crm/csv.ts",
      ],
      exclude: ["**/*.test.ts", "**/index.ts"],
      reporter: ["text", "html", "json"],
      reportsDirectory: "coverage",
    },
  },
});

