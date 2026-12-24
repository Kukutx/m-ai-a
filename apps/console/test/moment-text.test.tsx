// @vitest-environment happy-dom
// A day and its time in a page's words are one piece, with a space between them where only a narrower line ends.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { dateWithTime, unparted } from "@m-ai-a/ui/lib/moment";
import { MomentText } from "../src/shell/MomentText";

afterEach(cleanup);

const pieces = (words: string) => {
  const { container } = render(<MomentText>{words}</MomentText>);
  return { text: container.textContent, moments: [...container.querySelectorAll("[data-slot=moment]")].map((el) => el.textContent) };
};

it("holds the day and its time together, and leaves the other words as they are", () => {
  const at = dateWithTime("it", new Date(2026, 11, 22, 19, 4).toISOString());
  expect(pieces(`Corretta il ${at}`)).toEqual({ text: "Corretta il 22/12/2026, 19:04", moments: ["22/12/2026, 19:04"] });
  expect(pieces(`${unparted("ieri, 23:05")} · 3 file`)).toEqual({ text: "ieri, 23:05 · 3 file", moments: ["ieri, 23:05"] });
  expect(pieces("mai")).toEqual({ text: "mai", moments: [] });
});
