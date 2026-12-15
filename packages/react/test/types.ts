// Compiled by `pnpm typecheck` (after the widget's build): the types of this package must stay those of the widget's
// own declarations (packages/widget/dist/m-ai-a.d.ts, served as /widget/m-ai-a.d.ts), so they cannot drift.
/// <reference path="../../widget/dist/m-ai-a.d.ts" />
import type { LoaderConfig, MAiATool, PageContext, SearchResult, UserTokenProvider, WidgetApi } from "../src/types.js";

declare const widget: MAiAApi;
declare const ours: WidgetApi;
declare const config: LoaderConfig;

// Every option this package hands to the loader is one the widget reads, with the same type.
export const toLoader: MAiAConfig = config;
// The widget's API is what this package calls, and what it calls exists there.
export const fromWidget: WidgetApi = widget;
export const asWidget: Pick<MAiAApi, keyof WidgetApi> = ours;
export const tool: ToolRegistration = {} as MAiATool;
export const context: PageContextInput = {} as PageContext;
export const provider: Parameters<MAiAApi["identify"]>[0] = {} as UserTokenProvider;
export const hit: SearchResult = {} as Awaited<ReturnType<MAiAApi["search"]>>[number];
