/**
 * Where calls to a messaging provider may go (1.0.52). A provider's token travels with every call, so in production
 * only https:// on the default port to the provider's own hosts (each adapter's url fields list them) and to those the
 * server's operator lists (CHANNEL_PROVIDER_HOSTS: a partner gateway, an own Bot API server; `host:port` for another
 * port). OUTBOUND_ALLOW_PRIVATE_NETWORKS does not change this: it opens private networks, not other providers. Outside
 * production (development, tests) any address is taken. No imports of the adapters here: they use it too.
 */
import type { Config } from "../config.js";
import type { ChannelAdapter } from "./adapter.js";

/**
 * Which provider addresses this server takes: any (`any`: outside production), else only https:// to the provider's
 * own hosts and those of CHANNEL_PROVIDER_HOSTS.
 */
export interface ProviderPolicy {
  any: boolean;
  extra: readonly string[];
}

export const providerPolicyOf = (cfg: Pick<Config, "NODE_ENV" | "CHANNEL_PROVIDER_HOSTS">): ProviderPolicy => ({
  any: cfg.NODE_ENV !== "production",
  extra: cfg.CHANNEL_PROVIDER_HOSTS,
});

/** The hosts an adapter's calls may reach under the policy; null for any. */
export function providerHosts(adapter: ChannelAdapter, policy: ProviderPolicy): string[] | null {
  if (policy.any) return null;
  return [...new Set([...adapter.fields.flatMap((f) => (f.kind === "url" ? (f.hosts ?? []) : [])), ...policy.extra].map((h) => h.toLowerCase()))];
}

/**
 * Whether `url` is an address the hosts allow: any with null, else https:// to one of them, on the default port when
 * listed by name, on the port listed with it otherwise (`host:port`). `*.name` takes any host under `name` on the
 * default port: a provider serves the files people send from many hosts of its own (1.0.55).
 */
export function hostAllowed(url: string, hosts: readonly string[] | null): boolean {
  if (hosts === null) return true;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const name = u.hostname.toLowerCase();
    if (u.port === "" && hosts.some((h) => h.startsWith("*.") && name.endsWith(h.slice(1)) && name.length > h.length - 1)) return true;
    return (u.port === "" && hosts.includes(name)) || hosts.includes(u.host.toLowerCase());
  } catch {
    return false;
  }
}

