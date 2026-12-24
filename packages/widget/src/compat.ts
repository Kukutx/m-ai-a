/**
 * Built-ins newer than the browsers the widget supports (build.mjs: chrome90, firefox90, safari15), as small functions:
 * the build turns new syntax into old, but does not add missing methods. `Array.prototype.at` arrived in Chrome 92 and
 * Safari 15.4, `Object.hasOwn` in Chrome 93, Firefox 92 and Safari 15.4. test/compat.test.ts keeps the newer ones out.
 */

/** The last element of a list, or undefined when it is empty (what Array.prototype.at gives for -1). */
export const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

/** Whether an object has a property of its own (what Object.hasOwn tells). */
export const hasOwn = (o: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(o, key);
