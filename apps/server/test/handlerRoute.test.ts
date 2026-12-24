/** The route and path parameters of the handler that answered, also read after `next()` in a middleware. */
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { handlerParam, handlerRoute, trackHandler } from "../src/http/handlerRoute.js";

describe("handler route", () => {
  const seen: string[] = [];
  const read = (c: Parameters<typeof handlerRoute>[0]) => `${handlerRoute(c)} ${handlerParam(c, "id") ?? "-"}`;
  const app = new Hono();
  app.use("*", async (c, next) => {
    trackHandler(c);
    await next();
    seen.push(read(c));
  });
  app.use("/things/*", async (c, next) => {
    await next();
    const own = c.req.routeIndex;
    seen.push(read(c));
    expect(c.req.routeIndex).toBe(own);
  });
  app.use("/locked/*", (c) => c.text("no", 401));
  app.get("/things/export", (c) => c.text(read(c)));
  app.get("/things/:id", (c) => c.text(read(c)));
  app.get("/locked/:id", (c) => c.text(read(c)));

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
});
