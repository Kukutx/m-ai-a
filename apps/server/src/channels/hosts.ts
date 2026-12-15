/**
 * Where calls to a messaging provider may go (1.0.51). A provider's token travels with every call, so in production
 * only https:// to the provider's own hosts (each adapter's url fields list them) and to those the server's operator
 * lists (CHANNEL_PROVIDER_HOSTS: a partner gateway, an own Bot API server). Development and
 * OUTBOUND_ALLOW_PRIVATE_NETWORKS=true (self-hosted gateways, tests) take any address. No imports of the adapters here:
 * they use it too.
 */
import type { Config } from "../config.js";
import type { ChannelAdapter } from "./adapter.js";

/**
 * Which provider addresses this server takes: any (`any`: development, or OUTBOUND_ALLOW_PRIVATE_NETWORKS=true for
 * self-hosted gateways and tests), else only https:// to the provider's own hosts and those of CHANNEL_PROVIDER_HOSTS.
 */
export interface ProviderPolicy {
  any: boolean;
  extra: readonly string[];
}

export const providerPolicyOf = (cfg: Pick<Config, "NODE_ENV" | "OUTBOUND_ALLOW_PRIVATE_NETWORKS" | "CHANNEL_PROVIDER_HOSTS">): ProviderPolicy => ({
  any: cfg.NODE_ENV !== "production" || cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS,
  extra: cfg.CHANNEL_PROVIDER_HOSTS,
});

/** The hosts an adapter's calls may reach under the policy; null for any. */
export function providerHosts(adapter: ChannelAdapter, policy: ProviderPolicy): string[] | null {
  if (policy.any) return null;
  return [...new Set([...adapter.fields.flatMap((f) => (f.kind === "url" ? (f.hosts ?? []) : [])), ...policy.extra].map((h) => h.toLowerCase()))];
}

/** Whether `url` is an address the hosts allow: any with null, else https:// to one of them (by name, or name and port). */
export function hostAllowed(url: string, hosts: readonly string[] | null): boolean {
  if (hosts === null) return true;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (hosts.includes(u.hostname.toLowerCase()) || hosts.includes(u.host.toLowerCase()));
  } catch {
    return false;
  }
}

