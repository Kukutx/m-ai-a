/**
 * The widget's public API (window.MAiA) and options (window.MAiAConfig), as React code sees them. They follow
 * packages/widget/src/shared.ts and the widget's m-ai-a.d.ts; test/types.ts fails the typecheck if they drift.
 */

/** Extra context sent with every question, merged with the page address and title. Never personal data. */
export interface PageContext {
  url?: string;
  title?: string;
  locale?: string;
  /** Up to 20 short labels, e.g. `{ section: "billing" }`. */
  attributes?: Record<string, string>;
}

/** Returns a short-lived JWT signed by your backend for the signed-in user, or null when nobody is signed in. */
export type UserTokenProvider = () => string | null | undefined | Promise<string | null | undefined>;

export type MAiAEvent = "ready" | "open" | "close" | "message" | "error" | "handoff" | "tool" | "feedback" | "reset";

export type MAiAListener = (detail: unknown) => void;

/**
 * Something the assistant may do in this page: open a record, read the selection, fill a form. What the handler
 * returns (text or JSON) goes back to the assistant; throwing reports an error to it.
 */
export interface MAiATool<Args extends Record<string, unknown> = Record<string, unknown>> {
  /** Letters, digits, _ and -, starting with a letter (at most 64). */
  name: string;
  /** When the assistant should use it. */
  description: string;
  /** JSON Schema (type "object") of the arguments. */
  parameters?: Record<string, unknown>;
  handler: (args: Args) => unknown;
}

export interface SearchResult {
  index: number;
  documentId: string;
  title: string;
  url: string | null;
  snippet: string;
}

/** The options of the script tag (`data-*` attributes), in camelCase. Each one left out keeps the console's setting. */
export interface MAiAOptions {
  /** Language of the chat's own texts (`en`, `it`, `zh`, `es`, `fr`, `de`, `ja`, `pt`, or another with `strings`). */
  locale?: string;
  position?: "bottom-right" | "bottom-left";
  /** `#rrggbb`, or `auto` for the page's brand colour. */
  accentColor?: string;
  /** Element read for the brand colour, as `tag.class.class` (default `.btn.btn-primary`; empty for none). */
  accentProbe?: string;
  mode?: "light" | "dark" | "auto";
  preset?: "default" | "institutional" | "minimal" | "rounded" | "mascot";
  icon?: "chat" | "help" | "support" | "sparkle";
  iconUrl?: string;
  launcherLabel?: string;
  teaser?: string;
  teaserDelay?: number;
  /** false: no floating button; open the chat with `useMAiA().open()`. */
  launcher?: boolean;
  /** Open the chat when it loads. */
  open?: boolean;
  /** false: do not send the page address and title with questions. */
  pageContext?: boolean;
  /** false: leave the answer text out of the "message" event. */
  messageContent?: boolean;
  zIndex?: number;
  zIndexOpen?: number;
  offsetX?: number;
  offsetY?: number;
  launcherShape?: "circle" | "square";
  /** "session": forget the conversation when the tab closes (shared computers). */
  storage?: "local" | "session";
  /** The page's CSP nonce: put on the loader's script tag and used for what it loads. */
  nonce?: string;
  /** Your own wording for any of the chat's texts, by key. */
  strings?: Record<string, string>;
  /** API address, when it differs from `server`. */
  apiBase?: string;
}

/** window.MAiAConfig as the loader reads it. */
export interface LoaderConfig extends Omit<MAiAOptions, "nonce"> {
  widgetId: string;
  nonce?: string;
  target?: string;
}

/** window.MAiA, as far as this package uses it. */
export interface WidgetApi {
  readonly version: string;
  open(): void;
  close(): void;
  toggle(): void;
  ask(question: string): void;
  search(query: string, options?: { limit?: number }): Promise<SearchResult[]>;
  showHelp(options?: { articleId?: string; query?: string }): void;
  setContext(ctx: PageContext): void;
  identify(provider: UserTokenProvider | null): void;
  on(event: MAiAEvent, fn: MAiAListener): () => void;
  registerTool(tool: MAiATool): () => void;
  unregisterTool(name: string): void;
  destroy(): void;
}
