import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = defineConfig([
  ...nextVitals,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Test output (e2e build, Playwright reports and traces).
    ".next-e2e/**",
    "playwright-report/**",
    "test-results/**",
    // Subagent scratch workspaces (review snapshots hold tens of thousands of copied files).
    ".superpowers/**",
  ]),
]);

export default eslintConfig;
