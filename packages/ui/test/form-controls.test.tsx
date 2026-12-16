// @vitest-environment happy-dom
// The kit's textarea, native select and tabs: labelled like the other fields, the page's layout class on the right
// element, and tabs that move with the arrow keys.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NativeSelect, NativeSelectOption } from "../src/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../src/components/ui/tabs";
import { Textarea } from "../src/components/ui/textarea";

afterEach(cleanup);

describe("textarea", () => {
  it("is a labelled field that takes the page's props", () => {
    const onChange = vi.fn();
    render(
      <label>
        Note
        <Textarea maxLength={500} aria-invalid="true" onChange={onChange} className="mt-2" />
      </label>,
    );
    const field = screen.getByLabelText("Note") as HTMLTextAreaElement;
    expect(field.tagName).toBe("TEXTAREA");
    expect(field.maxLength).toBe(500);
    expect(field.className).toContain("mt-2");
    fireEvent.change(field, { target: { value: "Decided by the board" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("native select", () => {
  it("is the browser's own select, labelled, with the layout class on its wrapper", () => {
    const onChange = vi.fn();
    render(
      <label>
        Period
        <NativeSelect className="w-full" value="7" onChange={onChange}>
          <NativeSelectOption value="1">Today</NativeSelectOption>
          <NativeSelectOption value="7">Last 7 days</NativeSelectOption>
        </NativeSelect>
      </label>,
    );
    const select = screen.getByLabelText("Period") as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("7");
    expect(select.parentElement!.className).toContain("w-full");
    expect(select.className).not.toContain("w-fit");
    fireEvent.change(select, { target: { value: "1" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    // The arrow is drawn, not read.
    expect(select.parentElement!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("tabs", () => {
  it("are one tab stop, show the chosen panel and move with the arrow keys", async () => {
    render(
      <Tabs defaultValue="it">
        <TabsList aria-label="Languages">
          <TabsTrigger value="it">Italiano</TabsTrigger>
          <TabsTrigger value="en">English</TabsTrigger>
        </TabsList>
        <TabsContent value="it">Testo</TabsContent>
        <TabsContent value="en">Text</TabsContent>
      </Tabs>,
    );
    const [it_, en] = screen.getAllByRole("tab");
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe("Languages");
    expect(it_!.getAttribute("aria-selected")).toBe("true");
    expect(en!.getAttribute("tabindex")).toBe("-1");
    expect(screen.getByRole("tabpanel").textContent).toBe("Testo");
    it_!.focus();
    fireEvent.keyDown(it_!, { key: "ArrowRight" });
    // Radix moves the focus on the next task.
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(en);
    fireEvent.mouseDown(en!, { button: 0 });
    expect(en!.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").textContent).toBe("Text");
  });
});
