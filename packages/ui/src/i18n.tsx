/**
 * Texts of the console, as in the classic console (`static/admin/lib/i18n.js`): the English text is the key, a
 * catalogue per language maps it to the translation, `{0}`, `{1}` are placeholders, a missing entry falls back to
 * English. The language changes without a reload and is never in the address (design §5).
 */
import * as React from "react"

export const LANGUAGES = { it: "Italiano", en: "English" } as const
export type Lang = keyof typeof LANGUAGES
export type Catalog = Readonly<Record<string, string>>

const STORE_KEY = "m-ai-a-console-lang"

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && Object.hasOwn(LANGUAGES, v)
}

/** A console language for a language tag (`it-IT` → `it`), or null. */
export function langOf(tag: string | null | undefined): Lang | null {
  const base = String(tag ?? "").toLowerCase().split(/[-_]/)[0]
  return isLang(base) ? base : null
}

/** The person's saved choice, then the browser's languages, then the installation's, then Italian. */
export function initialLang(installation?: string | null): Lang {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(STORE_KEY)
  } catch {}
  if (isLang(saved)) return saved
  for (const l of navigator.languages ?? [navigator.language]) {
    const own = langOf(l)
    if (own) return own
  }
  return langOf(installation) ?? "it"
}

export function format(text: string, args: readonly unknown[]): string {
  return args.length ? text.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)] ?? "")) : text
}

export interface I18n {
  lang: Lang
  /** Translates an English text; `{0}`, `{1}`… are replaced by the arguments. */
  t: (text: string, ...args: unknown[]) => string
  /** The singular or the plural text for a count, by the language's rules (then translated, with the count as {0}). */
  plural: (count: number, one: string, other: string) => string
  setLang: (lang: Lang) => void
}

export function makeT(lang: Lang, catalogs: Partial<Record<Lang, Catalog>>): I18n["t"] {
  const catalog = catalogs[lang] ?? {}
  return (text, ...args) => format(catalog[text] ?? text, args)
}

const I18nContext = React.createContext<I18n | null>(null)

/** The translator in use, for the few texts inside the kit's components (screen-reader labels). */
let current: I18n["t"] = (text, ...args) => format(text, args)

/** Translates a text inside a kit component, in the language of the provider. */
export function kitText(text: string): string {
  return current(text)
}

export function I18nProvider({
  initial,
  catalogs,
  children,
}: {
  initial: Lang
  catalogs: Partial<Record<Lang, Catalog>>
  children: React.ReactNode
}) {
  const [lang, setLangState] = React.useState<Lang>(initial)
  const value = React.useMemo<I18n>(() => {
    const t = makeT(lang, catalogs)
    const rules = new Intl.PluralRules(lang)
    return {
      lang,
      t,
      plural: (count, one, other) => t(rules.select(count) === "one" ? one : other, count),
      setLang: (next) => {
        try {
          localStorage.setItem(STORE_KEY, next)
        } catch {}
        setLangState(next)
      },
    }
  }, [lang, catalogs])
  current = value.t
  React.useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18n {
  const v = React.useContext(I18nContext)
  if (!v) throw new Error("useI18n outside I18nProvider")
  return v
}

/** Marks an English text kept in data (menus, labels) for the catalogue check; translate it with `t` where shown. */
export const msg = (text: string): string => text
