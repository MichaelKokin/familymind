// Local operator tooling compiles only these trusted, fixed project modules.
// No uploaded content is executable and no private data is written to the checkout.
import ts from "typescript";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export async function privateClasses() {
  const output = path.join(checkout, ".local", "runtime", "private-lib");
  await fs.mkdir(output, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(output, "package.json"), '{"type":"commonjs"}\n', { mode: 0o600 });
  for (const name of ["model", "storage-contract", "storage-fs", "storage-blob", "storage", "server-store", "access", "evidence-adapter", "start-links"]) {
    const input = await fs.readFile(path.join(checkout, "src", "private-case", `${name}.ts`), "utf8");
    const result = ts.transpileModule(input, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
    await fs.writeFile(path.join(output, `${name}.js`), result.outputText, { mode: 0o600 });
  }
  const require = createRequire(import.meta.url);
  return { ...require(path.join(output, "storage.js")), ...require(path.join(output, "server-store.js")), ...require(path.join(output, "access.js")), ...require(path.join(output, "evidence-adapter.js")), ...require(path.join(output, "start-links.js")) };
}

/** The live researcher's modules for the Mac-side worker (same trusted, fixed list approach as above). */
export async function researchClasses() {
  const output = path.join(checkout, ".local", "runtime", "research-lib");
  await fs.mkdir(output, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(output, "package.json"), '{"type":"commonjs"}\n', { mode: 0o600 });
  const modules = ["model", "storage-contract", "storage-fs", "storage-blob", "storage", "server-store", "access", "runtime", "research-model", "research-server", "research-jobs", "research-queue", "methodology", "source-strategy-excerpt", "space-model", "space-logic", "space-store", "research-runner", "research-worker"];
  for (const name of modules) {
    const input = await fs.readFile(path.join(checkout, "src", "private-case", `${name}.ts`), "utf8");
    const result = ts.transpileModule(input, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
    await fs.writeFile(path.join(output, `${name}.js`), result.outputText, { mode: 0o600 });
  }
  const require = createRequire(import.meta.url);
  return { ...require(path.join(output, "storage.js")), ...require(path.join(output, "server-store.js")), ...require(path.join(output, "research-worker.js")) };
}

