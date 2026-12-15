import { getStore } from "./store.js";
import type { MAiAEvent, MAiAListener, MAiATool, PageContext, SearchResult, UserTokenProvider } from "./types.js";

/**
 * The assistant's API for this page. Calls made before the widget is there wait for it; context, identity, tools and
 * listeners stay set across remounts. The object and its functions never change, so they can go in effect dependencies.
 */
export interface MAiAHandle {
  open(): void;
  close(): void;
  toggle(): void;
  /** Opens the chat and asks this question. */
  ask(question: string): void;
  /** Searches the assistant's knowledge without an AI answer; only what this user may read. */
  search(query: string, options?: { limit?: number }): Promise<SearchResult[]>;
  /** The help center (widgets with it): its start, a search, or one article. */
  showHelp(options?: { articleId?: string; query?: string }): void;
  /** Labels sent with every question (merged with what was set before). Never personal data. */
  setContext(ctx: PageContext): void;
  /** The signed-in user: a function that returns a token signed by your backend, or null on sign-out. */
  identify(provider: UserTokenProvider | null): void;
  /** Something the assistant may do in this page. Returns the function that removes it (an effect's cleanup). */
  registerTool<Args extends Record<string, unknown> = Record<string, unknown>>(tool: MAiATool<Args>): () => void;
  unregisterTool(name: string): void;
  /** Listens to the widget's events. Returns the function that stops it. */
  on(event: MAiAEvent, fn: MAiAListener): () => void;
}

const noop = () => {};
const handle: MAiAHandle = {
  open: () => getStore()?.open(),
  close: () => getStore()?.close(),
  toggle: () => getStore()?.toggle(),
  ask: (question) => getStore()?.ask(question),
  search: (query, options) => getStore()?.search(query, options) ?? Promise.reject(new Error("[m-ai-a] search() runs in the browser only")),
  showHelp: (options) => getStore()?.showHelp(options),
  setContext: (ctx) => getStore()?.setContext(ctx),
  identify: (provider) => getStore()?.identify(provider),
  registerTool: (tool) => getStore()?.registerTool(tool) ?? noop,
  unregisterTool: (name) => getStore()?.unregisterTool(name),
  on: (event, fn) => getStore()?.on(event, fn) ?? noop,
};

/** The assistant's API (see MAiAHandle). Server rendering gets functions that do nothing. */
export function useMAiA(): MAiAHandle {
  return handle;
}
