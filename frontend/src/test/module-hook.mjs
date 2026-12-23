import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const stubs = {
  "next/head": pathToFileURL(join(srcRoot, "test/stubs/next-head.tsx")).href,
  "next/link": pathToFileURL(join(srcRoot, "test/stubs/next-link.tsx")).href,
  "next/router": pathToFileURL(join(srcRoot, "test/stubs/next-router.ts")).href,
  "next-i18next/pages": pathToFileURL(join(srcRoot, "test/stubs/next-i18next.ts")).href,
};

const cssModule = `
export default new Proxy({}, {
  get(_target, key) {
    return String(key);
  },
});
`;

function resolveLocal(specifier, context) {
  if (specifier.startsWith("@/")) return join(srcRoot, specifier.slice(2));
  const parent = context.parentURL ? fileURLToPath(context.parentURL) : srcRoot;
  return join(dirname(parent), specifier);
}

export async function resolve(specifier, context, nextResolve) {
  if (Object.prototype.hasOwnProperty.call(stubs, specifier)) {
    return { url: stubs[specifier], shortCircuit: true };
  }
  if (specifier.endsWith(".css")) {
    return { url: pathToFileURL(resolveLocal(specifier, context)).href, shortCircuit: true };
  }
  if (specifier.startsWith("@/") || specifier.startsWith(".")) {
    const target = resolveLocal(specifier, context);
    const candidates = [target, `${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.mjs`];
    const hit = candidates.find((item) => existsSync(item));
    if (hit) return { url: pathToFileURL(hit).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith(".css")) {
    return { format: "module", shortCircuit: true, source: cssModule };
  }
  if ((url.endsWith(".ts") || url.endsWith(".tsx")) && (url.includes("/src/") || url.includes("/design-review/"))) {
    const source = readFileSync(fileURLToPath(url), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
      fileName: url,
    });
    return { format: "module", shortCircuit: true, source: compiled.outputText };
  }
  return nextLoad(url, context);
}
