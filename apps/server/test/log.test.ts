/** The logger hides credentials wherever headers or cookies are logged (ADR 0008: the console's session is in a cookie). */
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/lib/log.js";

describe("log redaction", () => {
  it("never writes a cookie, a Set-Cookie, an Authorization header or a token", () => {
    const lines: string[] = [];
    const out = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const log = createLogger("info", out);
    const secret = "ga_cc_SECRETSECRETSECRETSECRETSECRETSECRETSECR";
    log.info({ req: { headers: { cookie: `__Host-ga_console=${secret}`, authorization: `Bearer ${secret}`, accept: "text/html" } } }, "a");
    log.info({ res: { headers: { "set-cookie": `__Host-ga_console=${secret}; Path=/` } } }, "b");
    log.info({ headers: { cookie: secret, "set-cookie": [secret] } }, "c");
    log.info({ request: { headers: { cookie: secret, "set-cookie": secret } } }, "d");
    log.info({ upstream: { cookie: secret, "set-cookie": secret, token: secret } }, "e");
    expect(lines).toHaveLength(5);
    const all = lines.join("\n");
    expect(all).not.toContain("SECRET");
    expect(all.match(/\[redacted\]/g)?.length).toBe(10);
    // What is not a credential stays.
    expect(JSON.parse(lines[0]!).req.headers.accept).toBe("text/html");
  });
});
