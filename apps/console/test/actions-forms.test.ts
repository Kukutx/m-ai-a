// The forms of Actions, MCP servers and Playbooks, as data: what each starts with, what it sends, and rule 9 (an
// action that writes asks the visitor first, by default, and the method decides what writes).
import { describe, expect, it } from "vitest";
import type { Action, McpServer } from "@m-ai-a/protocol";
import { actionBody, actionFormOf, newActionForm, readActionJson, withMethod, writes, writesUnasked } from "../src/pages/actions/actionForm";
import { changed, keepMyChanges, matches, msToSeconds, nameFromTitle, readHeaders, readObject, revisionOf, schemaFields, secondsToMs } from "../src/pages/actions/formState";
import { allowedValue, mcpBody, mcpFormOf, newMcpForm, toolChoices } from "../src/pages/mcp/mcpForm";
import { toolUse, visitorTitle } from "../src/pages/mcp/mcpWords";
import { newPlaybookForm, playbookBody, stepCount } from "../src/pages/playbooks/playbookForm";

const action = (over: Partial<Action> = {}): Action =>
  ({
    id: "act_1",
    name: "get_order",
    title: "Order status",
    description: "Looks up an order.",
    parameters: { type: "object", properties: {} },
    method: "GET",
    url: "https://api.example.org/orders/{orderId}",
    headerNames: ["Authorization"],
    headersUnreadable: false,
    confirm: false,
    requireUser: false,
    timeoutMs: 2500,
    enabled: true,
    revision: 4,
    ...over,
  }) as Action;

describe("what writes", () => {
  it("is every method but GET, whatever its case", () => {
    expect(["GET", "get"].map(writes)).toEqual([false, false]);
    expect(["POST", "PUT", "PATCH", "DELETE", "post"].map(writes)).toEqual([true, true, true, true, true]);
  });
});

describe("a new action", () => {
  it("starts with POST and asks the visitor first", () => {
    const f = newActionForm("Order number");
    expect(f.method).toBe("POST");
    expect(f.confirm).toBe(true);
    expect(f.timeout).toBe("10");
    expect(JSON.parse(f.parameters).properties.orderId.description).toBe("Order number");
  });

  it("follows the method until the person picks: GET runs without asking, back to POST asks again", () => {
    const get = withMethod(newActionForm("n"), "GET", false);
    expect(get.confirm).toBe(false);
    expect(withMethod(get, "DELETE", false).confirm).toBe(true);
  });

  it("does not move when the method stays on the same side", () => {
    const f = { ...newActionForm("n"), confirm: false };
    expect(withMethod(f, "PUT", false).confirm).toBe(false);
  });

  it("keeps the person's pick when the method changes", () => {
    const f = { ...newActionForm("n"), confirm: false };
    expect(withMethod(f, "GET", true).confirm).toBe(false);
    expect(withMethod({ ...f, method: "GET" }, "POST", true).confirm).toBe(false);
  });

  it("says when it writes without asking", () => {
    expect(writesUnasked({ method: "POST", confirm: false })).toBe(true);
    expect(writesUnasked({ method: "POST", confirm: true })).toBe(false);
    expect(writesUnasked({ method: "GET", confirm: false })).toBe(false);
  });
});

describe("an action's body", () => {
  it("always sends whether the visitor is asked, also when it is off", () => {
    const f = { ...newActionForm("n"), name: " a ", title: " A ", description: " d ", url: " https://api.example.org/x " };
    const read = readActionJson(f);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const body = actionBody({ ...f, confirm: false }, read);
    expect(body).toMatchObject({ name: "a", title: "A", description: "d", url: "https://api.example.org/x", confirm: false, timeoutMs: 10_000 });
    expect("confirm" in actionBody(f, read)).toBe(true);
    expect(body).not.toHaveProperty("headers");
    expect(body).not.toHaveProperty("revision");
  });

  it("keeps saved headers unless new ones are typed, and sends the revision it read", () => {
    const f = actionFormOf(action());
    expect(f.headers).toBe("");
    expect(f.timeout).toBe("2.5");
    const kept = readActionJson(f);
    if (!kept.ok) throw new Error("not read");
    expect(actionBody(f, kept, 4)).not.toHaveProperty("headers");
    expect(actionBody(f, kept, 4).revision).toBe(4);
    const typed = readActionJson({ ...f, headers: '{ "Authorization": "Bearer x" }' });
    if (!typed.ok) throw new Error("not read");
    expect(actionBody(f, typed).headers).toEqual({ Authorization: "Bearer x" });
  });

  it("names the field that cannot be sent", () => {
    const f = newActionForm("n");
    expect(readActionJson({ ...f, parameters: "{" })).toEqual({ ok: false, field: "parameters", why: "json" });
    expect(readActionJson({ ...f, parameters: "[]" })).toEqual({ ok: false, field: "parameters", why: "object" });
    expect(readActionJson({ ...f, headers: '{ "X-Key": 1 }' })).toEqual({ ok: false, field: "headers", why: "texts" });
    expect(readActionJson({ ...f, parameters: "  " }).ok).toBe(true);
  });
});

describe("form helpers", () => {
  it("reads JSON objects and headers", () => {
    expect(readObject("{}")).toEqual({ ok: true, value: {} });
    expect(readObject("null")).toEqual({ ok: false, why: "object" });
    expect(readHeaders("   ")).toEqual({ ok: true, value: undefined });
    expect(readHeaders("{}")).toEqual({ ok: true, value: {} });
  });

  it("puts this person's changes back on someone else's save", () => {
    const opened = { a: "1", b: "1", c: ["x"] };
    const mine = { a: "2", b: "1", c: ["x"] };
    const saved = { a: "9", b: "9", c: ["y"] };
    expect(keepMyChanges(opened, mine, saved)).toEqual({ a: "2", b: "9", c: ["y"] });
    expect(changed(opened, mine)).toBe(true);
    expect(changed(opened, { ...opened })).toBe(false);
  });

  it("reads a revision only when it is a number", () => {
    expect(revisionOf({ revision: 3 })).toBe(3);
    expect(revisionOf({ revision: "3" })).toBeUndefined();
    expect(revisionOf(null)).toBeUndefined();
  });

  it("searches every word, without case or accents", () => {
    expect(matches("", "x")).toBe(true);
    expect(matches("citta ORDINE", "Città", "Stato dell'ordine")).toBe(true);
    expect(matches("città rimborso", "Città", "ordine")).toBe(false);
    expect(matches("x", null, undefined)).toBe(false);
  });

  it("turns seconds into milliseconds and back", () => {
    expect(secondsToMs("2.5")).toBe(2500);
    expect(secondsToMs("30")).toBe(30_000);
    expect(msToSeconds(10_000)).toBe("10");
  });

  it("makes a name from a title", () => {
    expect(nameFromTitle("Rimborsi e resi", 64)).toBe("rimborsi_e_resi");
    expect(nameFromTitle("1° Città!", 64)).toBe("citta");
    expect(nameFromTitle("Help desk tickets", 9)).toBe("help_desk");
    expect(nameFromTitle("a", 64, 2)).toBe("");
    expect(nameFromTitle("???", 64)).toBe("");
  });

  it("lists a schema's input fields, nested and in lists", () => {
    const fields = schemaFields({
      type: "object",
      required: ["id"],
      properties: { id: { type: "string", description: "Order" }, where: { type: "object", properties: { city: { type: ["string", "null"], default: "Roma" } } }, tags: { type: "array", items: { type: "object", properties: { k: { enum: ["a"] } } } } },
    });
    expect(fields.map((f) => [f.path, f.type, f.required, f.def])).toEqual([
      ["id", "string", true, null],
      ["where", "object", false, null],
      ["where.city", "string | null", false, '"Roma"'],
      ["tags", "array", false, null],
      ["tags[].k", "enum", false, null],
    ]);
  });
});

const server = (over: Partial<McpServer> = {}): McpServer =>
  ({
    id: "mcp_1",
    name: "helpdesk",
    title: "Helpdesk",
    url: "https://mcp.example.org/mcp",
    headerNames: [],
    confirm: true,
    requireUser: false,
    allowedTools: null,
    enabled: true,
    tools: [
      { name: "open_ticket", title: "Open a ticket", description: "", inputSchema: {}, readOnly: false, approval: "approved", confirm: true },
      { name: "find_ticket", title: null, description: "", inputSchema: {}, readOnly: true, approval: "new" },
    ],
    pendingTools: 1,
    revision: 2,
    ...over,
  }) as McpServer;

describe("an MCP server's form", () => {
  it("offers every tool until some are chosen", () => {
    const f = mcpFormOf(server());
    expect(f.tools).toBe("all");
    expect(allowedValue(f)).toBeNull();
    expect(mcpFormOf(server({ allowedTools: [] })).tools).toBe("chosen");
    expect(allowedValue({ tools: "chosen", chosen: [], other: "" })).toEqual([]);
  });

  it("sends the names ticked and written, each once", () => {
    expect(allowedValue({ tools: "chosen", chosen: ["open_ticket"], other: " later_tool, open_ticket ,," })).toEqual(["open_ticket", "later_tool"]);
  });

  it("lists the server's tools, then names chosen before that it no longer lists", () => {
    expect(toolChoices(server({ allowedTools: ["open_ticket", "old_tool"] }))).toEqual([
      { name: "open_ticket", title: "Open a ticket", listed: true },
      { name: "find_ticket", title: null, listed: true },
      { name: "old_tool", title: null, listed: false },
    ]);
    expect(toolChoices(null)).toEqual([]);
  });

  it("asks the visitor by default, and sends headers and revision only when it has them", () => {
    const f = newMcpForm();
    expect(f.confirm).toBe(true);
    expect(mcpBody({ ...f, name: " helpdesk " }, undefined)).toEqual({ name: "helpdesk", title: "", url: "", allowedTools: null, confirm: true, requireUser: false, enabled: true });
    expect(mcpBody(f, { Authorization: "Bearer x" }, 2)).toMatchObject({ headers: { Authorization: "Bearer x" }, revision: 2 });
  });

  it("tells what visitors see of a tool, and whether it is in use", () => {
    const x = server();
    expect(visitorTitle(x, "open_ticket", x.tools[0])).toBe("Open a ticket");
    expect(visitorTitle(x, "find_ticket", x.tools[1])).toBe("Helpdesk: find ticket");
    expect(visitorTitle(x, "x", { title: "  " })).toBe("Helpdesk: x");
    expect(toolUse(x, x.tools[0]!)).toBe("inUse");
    expect(toolUse(x, x.tools[1]!)).toBe("waiting");
    expect(toolUse(server({ allowedTools: ["find_ticket"] }), x.tools[0]!)).toBe("hidden");
    expect(toolUse(x, { ...x.tools[0]!, confirm: undefined })).toBe("off");
  });
});

describe("a playbook's form", () => {
  it("starts enabled and sends trimmed texts with the revision it read", () => {
    const f = newPlaybookForm();
    expect(f.enabled).toBe(true);
    expect(playbookBody({ ...f, name: " refunds ", title: " Refunds ", description: " When asked. ", instructions: "\n1. Ask.\n" }, 7)).toEqual({
      name: "refunds",
      title: "Refunds",
      description: "When asked.",
      instructions: "1. Ask.",
      enabled: true,
      revision: 7,
    });
  });

  it("counts the lines that hold something", () => {
    expect(stepCount("1. Ask.\n\n  \n2. Check.\n")).toBe(2);
    expect(stepCount("")).toBe(0);
  });
});
