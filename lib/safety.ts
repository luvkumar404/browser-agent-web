import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";

export function isPublicAddress(address: string) {
  try {
    const parsed = ipaddr.process(address);
    return parsed.range() === "unicast";
  } catch { return false; }
}
export function validateUrl(raw: string, domains: string[] = []) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("Only HTTP and HTTPS URLs are allowed.");
  if (url.username || url.password) throw new Error("URLs containing credentials are blocked.");
  if (url.port && !["80", "443"].includes(url.port)) throw new Error("Only standard web ports are allowed.");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")) throw new Error("Local and internal addresses are blocked.");
  if (ipaddr.isValid(host) && !isPublicAddress(host)) throw new Error("Private and reserved addresses are blocked.");
  if (domains.length && !domains.includes(host)) throw new Error(`Domain ${host} is outside this run's allowlist.`);
  const denied = (process.env.BROWSER_DENIED_DOMAINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (denied.some(domain => host === domain || host.endsWith(`.${domain}`))) throw new Error("This domain is blocked by the operator.");
  return url;
}
export async function assertSafeUrl(raw: string, domains: string[] = []) {
  const url = validateUrl(raw, domains);
  const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true });
  if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new Error("DNS resolved to a private or reserved address.");
  return url;
}
