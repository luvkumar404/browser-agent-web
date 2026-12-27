import { RunError } from "./reliability";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";

export function isPublicAddress(address: string) {
  try {
    const parsed = ipaddr.process(address);
    return parsed.range() === "unicast" && (parsed.kind() === "ipv4" ||
      (parsed as ipaddr.IPv6).match(ipaddr.IPv6.parse("2000::"), 3));
  } catch { return false; }
}

// DNS64 can return a synthesized AAAA alongside its public A record. Only
// accept the well-known /96 prefix with an independently checked IPv4 twin.
export function publicDnsAnswers(answers: string[]) {
  return answers.length > 0 && answers.every(address => {
    if (isPublicAddress(address)) return true;
    if (!ipaddr.IPv6.isValid(address)) return false;
    const ip = ipaddr.IPv6.parse(address);
    if (!ip.match(ipaddr.IPv6.parse("64:ff9b::"), 96)) return false;
    const v4 = ip.toByteArray().slice(12).join(".");
    return answers.includes(v4) && isPublicAddress(v4);
  });
}
export function validateUrl(raw: string, domains: string[] = []) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!["https:", "http:"].includes(url.protocol)) throw new RunError("domain", "Only HTTP and HTTPS URLs are allowed.");
  if (url.username || url.password) throw new RunError("domain", "URLs containing credentials are blocked.");
  if (url.port && !["80", "443"].includes(url.port)) throw new RunError("domain", "Only standard web ports are allowed.");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")) throw new RunError("domain", "Local and internal addresses are blocked.");
  if (ipaddr.isValid(host) && !isPublicAddress(host)) throw new RunError("domain", "Private and reserved addresses are blocked.");
  if (domains.length && !domains.includes(host)) throw new RunError("domain", `Domain ${host} is outside this run's allowlist.`);
  const denied = (process.env.BROWSER_DENIED_DOMAINS || "").split(",").map(s => s.trim().toLowerCase().replace(/\.$/, "")).filter(Boolean);
  if (denied.some(domain => host === domain || host.endsWith(`.${domain}`))) throw new RunError("domain", "This domain is blocked by the operator.");
  return url;
}
export async function assertSafeUrl(raw: string, domains: string[] = []) {
  return (await resolveTarget(raw, domains)).url;
}
export async function resolveTarget(raw: string, domains: string[]) {
  const url = validateUrl(raw, domains);
  const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true }).catch(() => {
    throw new RunError("navigation", "DNS lookup failed. Check the hostname or choose another allowed page.");
  });
  if (!publicDnsAnswers(addresses.map(a => a.address))) throw new RunError("domain", "DNS resolved to a private or reserved address.");
  const address = addresses.find(a => a.family === 4)?.address ?? addresses[0].address;
  return { url, address };
}
