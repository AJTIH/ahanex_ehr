import path from "node:path";
import { transformWithOxc } from "vite";
import { defineConfig } from "vitest/config";

// Unit + component tests (`npm test`). No database, no network: repositories and Next.js server APIs
// are mocked per test. Component tests opt into a browser-like DOM with `// @vitest-environment jsdom`.

// Pages and some components are .js files containing JSX (Next allows it, Vite does not). Compile them
// as .jsx before Vite tries to parse them.
const jsxInJsFiles = {
  name: "jsx-in-js-files",
  enforce: "pre",
  async transform(code, id) {
    const file = id.split("?")[0];
    if (!file.endsWith(".js") || !file.includes("/src/") || !/<[A-Za-z]/.test(code)) return null;
    return transformWithOxc(code, file.replace(/\.js$/, ".jsx"), { jsx: { runtime: "automatic" } });
  },
};

export default defineConfig({
  plugins: [jsxInJsFiles],
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": path.resolve("src"),
      "server-only": path.resolve("test-support/server-only.js"),
    },
  },
  test: {
    environment: "node",
    env: { NODE_ENV: "test" }, // a shell that exports NODE_ENV=development must not change what the unit tests see
    include: ["src/**/test/**/*.test.{js,jsx}"],
    setupFiles: ["test-support/dom-setup.js"],
    clearMocks: true,
  },
});
