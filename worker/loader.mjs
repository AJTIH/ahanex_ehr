// Module-resolution hook for the HR worker (see register.mjs). Rewrites only:
//   "@/x"                          -> src/x (probes .js, .jsx, /index.js)
//   "server-only"                  -> empty module
//   "@/lib/auth/request-context"   -> worker/stubs/request-context.js
//   "next/xyz" (no extension)      -> "next/xyz.js" (Node ESM needs it)
import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src");
const stubUrl = pathToFileURL(path.join(root, "worker", "stubs", "request-context.js")).href;
const SERVER_ONLY = "worker:server-only";

const isFile = (p) => existsSync(p) && statSync(p).isFile();

function probe(base) {
  const candidates = [base, `${base}.js`, `${base}.jsx`, path.join(base, "index.js")];
  return candidates.find(isFile);
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") {
    return { url: SERVER_ONLY, shortCircuit: true };
  }
  if (specifier.startsWith("@/")) {
    const rel = specifier.slice(2);
    if (rel === "lib/auth/request-context") {
      return { url: stubUrl, shortCircuit: true };
    }
    const file = probe(path.join(srcDir, rel));
    if (!file) throw new Error(`HR worker loader: cannot resolve "${specifier}" under src/`);
    return { url: pathToFileURL(file).href, shortCircuit: true };
  }
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    // Next ships CommonJS subpaths without extensions (next/navigation); Node ESM needs the .js.
    if (error?.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith("next/") && !specifier.endsWith(".js")) {
      return nextResolve(`${specifier}.js`, context);
    }
    throw error;
  }
}

export async function load(url, context, nextLoad) {
  if (url === SERVER_ONLY) {
    return { format: "module", source: "export {};", shortCircuit: true };
  }
  return nextLoad(url, context);
}
