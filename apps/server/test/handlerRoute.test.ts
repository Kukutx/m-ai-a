/** The route and path parameters of the handler that answered, also read after `next()` in a middleware and where an error is answered. */
import { Hono, type Context, type Next } from "hono";
import { describe, expect, it } from "vitest";
import { param } from "../src/http/define.js";
import { handlerParam, handlerRoute, trackHandler } from "../src/http/handlerRoute.js";

describe("handler route", () => {
  const seen: string[] = [];
  const read = (c: Context) => `${handlerRoute(c)} ${handlerParam(c, "id") ?? "-"}`;
  const after = async (c: Context, next: Next) => {
    const own = c.req.routeIndex;
    await next();
    // Hono has put the index back to the middleware's own; the reads leave it there.
    expect(c.req.routeIndex).toBe(own);
    seen.push(read(c));
    expect(c.req.routeIndex).toBe(own);
  };
  const app = new Hono();
  app.onError((_err, c) => c.text(read(c), 500));
  app.use("*", async (c, next) => {
    trackHandler(c);
    await after(c, next);
  });
  app.use("/things/*", after);
  app.use("/locked/*", (c) => c.text("no", 401));
  app.use("/late/*", async (c, next) => {
    await after(c, next);
    throw new Error("after the answer");
  });
  app.get("/things/export", (c) => c.text(read(c)));
  app.get("/things/:id", (c) => c.text(read(c)));
  app.get("/things/:id/broken", () => {
    throw new Error("in the handler");
  });
  let answered = () => {};
  let left: Promise<string> = Promise.resolve("");
  app.get("/things/:id/mail", (c) => {
    // As a route that writes an e-mail once it has answered.
    left = new Promise<void>((done) => (answered = done)).then(() => param(c as never, "id"));
    return c.text(param(c as never, "id"));
  });
  app.get("/locked/:id", (c) => c.text(read(c)));
  app.get("/late/:id", (c) => c.text(read(c)));

  const get = async (path: string) => {
    seen.length = 0;
    return (await app.request(path)).text();
  };

  it("reads the route and parameters of the handler that answered, in it and after next()", async () => {
    expect(await get("/things/t1")).toBe("/things/:id t1");
    expect(seen).toEqual(["/things/:id t1", "/things/:id t1"]);
  });

  it("is the route that answered, not the last route that matched", async () => {
    expect(await get("/things/export")).toBe("/things/export -");
    expect(seen).toEqual(["/things/export -", "/things/export -"]);
  });

  it("gives a path parameter to what a handler leaves running after its answer", async () => {
    expect(await get("/things/t1/mail")).toBe("t1");
    answered();
    expect(await left).toBe("t1");
  });

  it("is the middleware's route when a middleware answered", async () => {
    expect(await get("/locked/t1")).toBe("no");
    expect(seen).toEqual(["/locked/* -"]);
  });

  it("is the handler's route where an error is answered, also one thrown by a middleware after the handler", async () => {
    expect(await get("/things/t1/broken")).toBe("/things/:id/broken t1");
    expect(seen).toEqual(["/things/:id/broken t1", "/things/:id/broken t1"]);
    expect(await get("/late/t1")).toBe("/late/:id t1");
  });
});
