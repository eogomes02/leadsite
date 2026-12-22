import { defineConfig, globalIgnores } from "eslint/config";
import nextPlugin from "@next/eslint-plugin-next";
import tseslint from "typescript-eslint";

const nextRules = {
  ...nextPlugin.configs.recommended.rules,
  ...nextPlugin.configs["core-web-vitals"].rules,
};

export default defineConfig(
  ...tseslint.configs.recommended,
  { plugins: { "@next/next": nextPlugin }, rules: nextRules },
  globalIgnores([".next/**", "coverage/**", "playwright-report/**", "test-results/**"]),
);

