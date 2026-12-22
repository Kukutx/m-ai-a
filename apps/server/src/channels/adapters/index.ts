/** Every channel adapter the server has. A new provider is one file next to these and one line here. */
import type { ChannelAdapterInfo } from "@m-ai-a/protocol";
import { CHANNEL_FIELDS, type ChannelAdapter } from "../adapter.js";
import { instagram } from "./instagram.js";
import { messenger } from "./messenger.js";
import { simulator } from "./simulator.js";
import { telegram } from "./telegram.js";
import { whatsapp } from "./whatsapp.js";

/** The adapter with the settings every channel has (CHANNEL_FIELDS) after its own. */
const withChannelFields = (a: ChannelAdapter): ChannelAdapter => ({ ...a, fields: [...a.fields, ...CHANNEL_FIELDS] });

export const ADAPTERS: readonly ChannelAdapter[] = [whatsapp, telegram, messenger, instagram, simulator].map(withChannelFields);

export const adapterOf = (id: string): ChannelAdapter | null => ADAPTERS.find((a) => a.id === id) ?? null;

/** What the admin API lists: the fields to draw a form from, and the capabilities with default settings. */
export const adapterInfo = (a: ChannelAdapter): ChannelAdapterInfo => ({
  id: a.id,
  title: a.title,
  docsUrl: a.docsUrl,
  fields: [...a.fields],
  capabilities: a.capabilities({ settings: Object.fromEntries(a.fields.map((f) => [f.name, f.default])) }),
  evidence: [...a.evidence],
});
