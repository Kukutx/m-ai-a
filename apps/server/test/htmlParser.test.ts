/**
 * What patches/node-html-parser@9.0.22.patch changes in the HTML parser, besides what pageReader.test.ts reads through
 * the page reader: in both builds the package ships for Node.js, the one the server imports and the one for `require`.
 */
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import * as imported from "node-html-parser";

const required = createRequire(import.meta.url)("node-html-parser") as typeof imported;

/** The page reader's options (BROWSER_LIKE in html.ts), and those of its flat layout. */
const flat = { blockTextElements: { script: false, style: false, noscript: false, iframe: false, noembed: false, pre: true, title: true, textarea: true, xmp: true } };
const browserLike = { ...flat, closeAllByClosing: true, parseNoneClosedTags: true };

describe.each([
  ["import", imported],
  ["require", required],
])("the patched HTML parser (%s)", (_, { parse }) => {
  it("closes only up to the element an end tag names, whatever the case of either", () => {
    for (const [html, tree] of [
      ["<div><main><section><div><span>x</div><p>y</p></section></main></div>", "<div><main><section><div><span>x</span></div><p>y</p></section></main></div>"],
      ["<DIV><section><div><span>x</Div><p>y</p></SECTION>z</div>w", "<DIV><section><div><span>x</span></div><p>y</p></section>z</DIV>w"],
      // An element that is no longer open takes no end tag of its name.
      ["<div><i>a</i><b>b</i>c</b></div>", "<div><i>a</i><b>bc</b></div>"],
      ["<ul><li>a<li><b>b</ul>c</li>d", "<ul><li>a</li><li><b>b</b></li></ul>cd"],
    ])
      expect(parse(html!, browserLike).toString()).toBe(tree);
  });

  it("reads the end tag of a heading, and a </p> that closes no paragraph, as a browser does", () => {
    for (const [html, tree] of [
      ["<div><p>a<ul><li>b</ul>c</p>d</div>", "<div><p>a</p><ul><li>b</li></ul>c<p></p>d</div>"],
      ["<P>a<SECTION>b</P>c</SECTION></p></P>d", "<P>a</P><SECTION>b<P></P>c</SECTION><p></p>d"],
      ["<h1><h2>a</h1>b", "<h1></h1><h2>a</h2>b"],
      ["<main><h2><b>a</h3>b</h2>c</h2></main>", "<main><h2><b>a</b></h2>bc</main>"],
      // The innermost heading, though one of the tag's level is open too; and only in the same table (a cell outside any is none).
      ["<h3><span><h1>a</h3>b</h1>c", "<h3><span><h1>a</h1>b</span></h3>c"],
      ["<h2>a<table><tr><td>b</h3>c</h2>d</td></tr></table>e</h3>f", "<h2>a<table><tr><td>bcd</td></tr></table>e</h2>f"],
      ["<h2>a<td>b</h2>c", "<h2>a<td>b</td></h2>c"],
      ["<TABLE><TR><TD><H4>a</h5>b</TABLE>c</h4>d", "<TABLE><TR><TD><H4>a</H4>b</TD></TR></TABLE>cd"],
    ])
      expect(parse(html!, browserLike).toString()).toBe(tree);
    // The other options are as the package has them.
    expect(parse("<p>a<div>b</p>c</div><h1><h2>a</h1>b</h2>", { ...flat, closeAllByClosing: true }).toString()).toBe("<p>a</p><div>bc</div><h1></h1><h2>ab</h2>");
  });

  it("reads on after a text element whose own tag ends with a slash", () => {
    for (const [html, tree] of [
      ["<svg><title/><g></g></svg><title>a<b></title>", "<svg><title></title><g></g></svg><title>a<b></title>"],
      ['<p>a<iframe src="/x"/>b</p>', '<p>a<iframe src="/x"></iframe>b</p>'],
      ["<TEXTAREA/>a<b>c</b>", "<TEXTAREA></TEXTAREA>a<b>c</b>"],
    ])
      for (const options of [browserLike, flat]) expect(parse(html!, options).toString()).toBe(tree);
    // Without the list of text elements, as the package has it.
    expect(parse("<title/>a<b>c</b>").toString()).toBe("<title>a<b>c</b></title>");
  });

  it("lays out the elements left open in the flat layout, and keeps those the parser keeps to the end", () => {
    for (const [html, laidOut] of [
      ["<p>a<b>b<i>c<b>d<b>e<b>f", "<p>abcd<b>e</b>f</p>"],
      ["<p>a<template>b<i>c", "<p>a<template>bc</template></p>"],
      ["<div><svg><b>x<svg>y<i>z", "<div><svg>x<svg>yz</svg></svg></div>"],
      ["<p>a<i>b<SVG>c<b>d<b>e<b>f", "<p>ab<SVG>cd<b>e</b>f</SVG></p>"],
    ])
      expect(parse(html!, flat).toString()).toBe(laidOut);
  });

  it("reads in time many end tags that close none of many open elements", () => {
    const since = process.threadCpuUsage();
    const root = parse(`${"<b>".repeat(50_000)}x${"</i>".repeat(200_000)}`, browserLike);
    const used = process.threadCpuUsage(since);
    expect(root.childNodes.length).toBe(1);
    expect((used.user + used.system) / 1000).toBeLessThan(1500);
  });

  it("finds the elements of a page in document order", () => {
    const root = parse(`<main><div class="h-event"><p>x</p><a href="/a"><time class="dt-start">1</time></a></div><p hidden>y</p><nav>z</nav></main><time class="dt-start">2</time>`, browserLike);
    const found = (selector: string) => root.querySelectorAll(selector).map((el) => el.rawTagName + el.text);
    expect(found("p,nav,a[href]")).toEqual(["px", "a1", "py", "navz"]);
    expect(found("[hidden],nav")).toEqual(["py", "navz"]);
    expect(found(".h-event .dt-start")).toEqual(["time1"]);
    expect(found("h1")).toEqual([]);
  });
});
