// @vitest-environment happy-dom
// test/setup.ts: what no test scripted is answered on this machine, never sent to the network.
import { expect, it } from "vitest";

it("answers a request no test scripted as a server that is down, with no name lookup", async () => {
  // As a widget destroyed at the end of a test asks the server to stop its run: a name that never resolves, from the page.
  const res = await fetch("https://api.example/v1/runs/run_1/cancel", { method: "POST", headers: { authorization: "Bearer t" } });
  expect([res.status, res.ok]).toEqual([503, false]);
});
