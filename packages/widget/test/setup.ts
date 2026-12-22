// Every request goes through the fetch each test scripts; client.test.ts drives XMLHttpRequest itself.
globalThis.XMLHttpRequest = undefined as unknown as typeof XMLHttpRequest;
// The reading aids' file is not built here: a widget that offers them starts nothing, unless a test imports access.ts.
if (typeof window != "undefined") window.__mAiAAccess = { start() {}, stop() {} };
