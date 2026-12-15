// After `tsc -p tsconfig.build.json`: the entry stays a client module ("use client" first, for React Server Components
// and the Next.js App Router), and the built files load in Node.js, where there is no window (server rendering).
import { readFile } from "node:fs/promises";

const entry = await readFile(new URL("./dist/index.js", import.meta.url), "utf8");
if (!/^"use client";/.test(entry)) {
  console.error('react: dist/index.js does not start with "use client"');
  process.exit(1);
}
const mod = await import(new URL("./dist/index.js", import.meta.url).href);
if (typeof mod.MAiA !== "function" || typeof mod.useMAiA !== "function") {
  console.error("react: dist/index.js does not export MAiA and useMAiA");
  process.exit(1);
}
console.log("react: dist/ built (a client module that loads without a browser)");
