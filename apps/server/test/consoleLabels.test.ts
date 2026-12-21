// @vitest-environment happy-dom
/**
 * Console form labels: a field that may be left empty says so in its label, «(optional)» as each language writes it
 * (docs/console-form-pattern.md rule 5); the control remembers its label without it, so an error message names the
 * field («Subtitle: …», not «Subtitle (optional): …») and data-label stays the field's name.
 */
import { beforeAll, describe, expect, it } from "vitest";

let labels: any;
let form: any;
let ui: any;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  labels = await import("../static/admin/lib/labels.js");
  form = await import("../static/admin/lib/form.js");
  ui = await import("../static/admin/lib/ui.js");
});

describe("console form labels", () => {
  it("names a field without its «(optional)», in English, Italian and Chinese", () => {
    expect(labels.bareLabel("Subtitle (optional)")).toBe("Subtitle");
    expect(labels.bareLabel("Descrizione (facoltativa)")).toBe("Descrizione");
    expect(labels.bareLabel("Deve contenere (facoltativo)")).toBe("Deve contenere");
    expect(labels.bareLabel("Intestazioni (facoltative)")).toBe("Intestazioni");
    expect(labels.bareLabel("Tag (facoltativi)")).toBe("Tag");
    expect(labels.bareLabel("副标题（可选）")).toBe("副标题");
    expect(labels.bareLabel("请求头(可选)")).toBe("请求头");
  });

  it("leaves a label without the marker as it is", () => {
    for (const text of ["Name", "Headers (JSON, stored encrypted)", "Timeout (seconds)", "Finestra di contesto (token)", "上下文窗口（token）"]) expect(labels.bareLabel(text)).toBe(text);
  });

  it("is the same function form.js gives", () => {
    expect(form.bareLabel).toBe(labels.bareLabel);
  });

  it("keeps the field's name for error messages, its label still saying «(optional)»", () => {
    const input = ui.h("input", { name: "subtitle" });
    const el = form.field("Subtitle (optional)", input, "Under the name.");
    expect(input.dataset.label).toBe("Subtitle");
    expect(el.fmParts.name.textContent).toBe("Subtitle (optional)");
    const other = ui.h("input", { name: "description" });
    form.field("Descrizione (facoltativa)", other);
    expect(other.dataset.label).toBe("Descrizione");
  });
});
