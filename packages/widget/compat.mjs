// Built-ins and syntax newer than the browsers the widget supports (chrome90, firefox90, safari15: TARGETS). esbuild
// turns new syntax into old for them but adds no missing methods, so one of these in the code throws there. build.mjs
// checks the bundles it writes (dependencies included) and test/compat.test.ts the sources; src/compat.ts has small
// functions in their place. Each with the first version of the three that has it.
export const TARGETS = ["es2020", "chrome90", "firefox90", "safari15"];

export const NEWER = [
  ["Array/String .at()", /\.at\(/, "Chrome 92, Safari 15.4"],
  ["Object.hasOwn()", /\bObject\.hasOwn\(/, "Chrome 93, Firefox 92, Safari 15.4"],
  ["Array .findLast() / .findLastIndex()", /\.findLast(Index)?\(/, "Chrome 97, Firefox 104, Safari 15.4"],
  ["Array .toSorted() / .toReversed() / .toSpliced() / .with()", /\.(toSorted|toReversed|toSpliced|with)\(/, "Chrome 110, Firefox 115, Safari 16"],
  ["Object.groupBy() / Map.groupBy()", /\b(Object|Map)\.groupBy\(/, "Chrome 117, Firefox 119, Safari 17.4"],
  ["structuredClone()", /\bstructuredClone\(/, "Chrome 98, Firefox 94, Safari 15.4"],
  ["crypto.randomUUID()", /\brandomUUID\(/, "Chrome 92, Firefox 95, Safari 15.4"],
  ["AbortSignal.timeout() / .any()", /\bAbortSignal\.(timeout|any)\(/, "Chrome 103, Firefox 100, Safari 16"],
  ["Promise.withResolvers()", /\bPromise\.withResolvers\(/, "Chrome 119, Firefox 121, Safari 17.4"],
  ["Array.fromAsync()", /\bArray\.fromAsync\(/, "Chrome 121, Firefox 115, Safari 16.4"],
  ["String .isWellFormed() / .toWellFormed()", /\.(isWellFormed|toWellFormed)\(/, "Chrome 111, Firefox 119, Safari 16.4"],
  ["Intl.Segmenter", /\bIntl\.Segmenter\b/, "Chrome 87, Firefox 125, Safari 14.1"],
  ["dialog .showModal()", /\.showModal\(/, "Chrome 37, Firefox 98, Safari 15.4"],
  ["regular expression lookbehind", /\(\?<[=!]/, "Chrome 62, Firefox 78, Safari 16.4"],
];

/** Each use of one of NEWER in `code`: its name, the line and the browsers that first have it. */
export function newerApis(code) {
  const found = [];
  code.split("\n").forEach((line, i) => {
    for (const [name, re, since] of NEWER) if (re.test(line)) found.push({ name, line: i + 1, since });
  });
  return found;
}
