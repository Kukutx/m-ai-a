"use client";
// A client module (React Server Components, Next.js App Router): nothing here touches window when imported.
export { MAiA, type MAiAProps } from "./MAiA.js";
export { useMAiA, type MAiAHandle } from "./useMAiA.js";
export type { MAiAEvent, MAiAListener, MAiAOptions, MAiATool, PageContext, SearchResult, UserTokenProvider } from "./types.js";
