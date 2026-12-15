/** Answers read aloud (features.readAloud, 1.0.49): the browser's speech synthesis, with a voice on the device only. */
import { plainText } from "../markdown.js";

/** The answer read now, by its message key; `done` puts its button back. */
let reading: { key: string; done: () => void } | null = null;

const synth = (): SpeechSynthesis | null => (typeof speechSynthesis === "object" && typeof SpeechSynthesisUtterance === "function" ? speechSynthesis : null);

/**
 * A voice installed on the device (`localService`, so the text stays there) for the language: the same region first
 * ("it-IT" for "it-IT"), else any of the language ("it-CH" for "it"). Null: none, or no speech synthesis.
 */
export function localVoice(lang: string): SpeechSynthesisVoice | null {
  const voices = synth()?.getVoices().filter((v) => v.localService) ?? [];
  const want = lang.toLowerCase().replace("_", "-");
  const base = want.split("-")[0];
  const norm = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace("_", "-");
  return voices.find((v) => norm(v) === want) ?? voices.find((v) => norm(v).split("-")[0] === base) ?? null;
}

/** What is read: the answer's words, without addresses, citation markers or markdown marks. */
export function spokenText(md: string): string {
  return plainText(md.replace(/(^|[^(])<?https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*]>?/g, "$1"))
    .replace(/^\s*(?:[-*+>]|\|)\s*/gm, "")
    .replace(/\s*\|\s*/g, ", ")
    .replace(/\(\s*\)/g, "");
}

export const readingKey = (): string | null => reading?.key ?? null;

/** Reading stops: on a second press, a close of the panel, a new answer. */
export function stopReading() {
  if (!reading) return;
  const r = reading;
  reading = null;
  r.done();
  synth()?.cancel();
}

/** Reads the answer aloud; `done` once it ends or is stopped. False: no voice for its language. */
export function readAloud(key: string, md: string, lang: string, done: () => void): boolean {
  stopReading();
  const s = synth();
  const voice = localVoice(lang);
  if (!s || !voice) return false;
  const u = new SpeechSynthesisUtterance(spokenText(md));
  u.voice = voice;
  u.lang = voice.lang;
  const own = { key, done };
  u.onend = u.onerror = () => {
    if (reading !== own) return;
    reading = null;
    done();
  };
  reading = own;
  s.speak(u);
  return true;
}

/** A button drawn again for the answer read now takes over its end. */
export function rebind(key: string, done: () => void) {
  if (reading?.key === key) reading.done = done;
}

/** Calls `f` once the browser's voices are listed (Chrome lists them after the page loads). */
export function onVoices(f: () => void) {
  synth()?.addEventListener("voiceschanged", f, { once: true });
}
