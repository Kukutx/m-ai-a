// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CardTitle } from "../src/components/ui/card";

describe("the kit keeps the classes it writes", () => {
  it("gives a card title its line height after its size: tailwind-merge drops a leading-* that a later text-* follows", () => {
    render(
      <>
        <CardTitle>Title</CardTitle>
        <CardTitle variant="figure">12</CardTitle>
      </>,
    );
    expect(screen.getByText("Title").className).toMatch(/\btext-lg\b.*\bleading-tight\b/);
    expect(screen.getByText("12").className).toMatch(/\btext-2xl\b.*\bleading-none\b/);
  });
});
