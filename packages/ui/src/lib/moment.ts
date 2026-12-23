/** "22/12/2026, 19:04": the day and the time in figures, as a language writes them. */
const FIGURES: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }

/** m-ai-a: a day and its time in words of their own ("today, 19:04"), never parted at the end of a line. */
export const unparted = (moment: string): string => moment.replace(/\s/g, "\u00a0")

/**
 * m-ai-a: a date with its time, on its own or inside a sentence. A line never ends between the two: a time alone at the
 * start of the next one says nothing.
 */
export const dateWithTime = (lang: string, at: string, style: Intl.DateTimeFormatOptions = FIGURES): string =>
  unparted(new Date(at).toLocaleString(lang, style))
