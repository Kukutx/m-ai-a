/** The route and path parameters of the handler that answered, also read after `next()` in a middleware and where an error is answered. */
import { Hono, type Context, type Next } from "hono";
import { describe, expect, it } from "vitest";
import { handlerParam, handlerRoute, trackHandler } from "../src/http/handlerRoute.js";

/**
 * `putBack`: each middleware sets the route index back to its own after `next()`, as Hono 5 does, so these tests
 * check on Hono 4 too that nothing reads at the middleware's index.
 */
describe.each([
  { putBack: false, name: "index left on the last handler (Hono 4)" },
  { putBack: true, name: "index put back after next() (Hono 5)" },
])("handler route, $name", ({ putBack }) => {
  const seen: string[] = [];
  const read = (c: Context) => `${handlerRoute(c)} ${handlerParam(c, "id") ?? "-"}`;
  const after = async (c: Context, next: Next) => {
    const own = c.req.routeIndex;
    await next();
    if (putBack) c.req.routeIndex = own;
    const before = c.req.routeIndex;
    seen.push(read(c));
    expect(c.req.routeIndex).toBe(before);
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
