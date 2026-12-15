// Every request goes through the fetch each test scripts; client.test.ts drives XMLHttpRequest itself.
globalThis.XMLHttpRequest = undefined as unknown as typeof XMLHttpRequest;
