import { z } from "zod";
import { RunError, pageProblem } from "./reliability";
import { validateUrl } from "./safety";
import type { Run, Source } from "./types";

type Page = { url: string; title: string; text: string; issue?: string; elements?: { href?: string; name?: string }[] };
const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();
const article = z.strictObject({
  title: z.string().trim().min(5).max(200), date: z.string().trim().min(4).max(50),
  link: z.string().url().max(2048),
});
const citation = z.object({
  url: z.string().max(2048), quote: z.string().trim().min(5).max(400),
  product: z.string().trim().min(2).max(160).optional(), price: z.string().trim().max(50).optional(),
});
type Citation = z.infer<typeof citation>;

export function evidencePolicy(task: string) {
  const comparison = /\b(cheapest|lowest (?:price|cost)|best (?:price|deal)|compare .*(?:prices?|costs?)|price comparison)\b/i.test(task);
  if (comparison || /\b(price|how much (?:is|does|for)|cost of)\b/i.test(task)) {
    const three = /\b(?:3|three)\s+(?:different\s+)?(?:sites|websites|stores|sellers|retailers)\b/i.test(task);
    return { kind: "price", minimumSites: comparison ? (three ? 3 : 2) : 1 } as const;
  }
  if (/\b(latest|most recent|today|current(?:ly)?|news|release date|availability|in stock)\b/i.test(task)) {
    return { kind: "research" } as const;
  }
  return { kind: "ordinary" } as const;
}

export function evidenceInstructions(task: string) {
  const policy = evidencePolicy(task);
  if (policy.kind === "ordinary") return "";
  const base = 'For success include finish.args.sources as an array of {url,quote}. Use exact visited page URLs and copy short contiguous visible passages (5-400 characters).';
  if (policy.kind === "research") return base;
  return base + ` For this price task include product and price in each source, e.g. {"url":"...","quote":"Example item ₹1,200","product":"Example item","price":"₹1,200"}. Each quote must show the item and its full currency price together. Visit at least ${policy.minimumSites} distinct seller host(s) directly. Use the same product and currency. Avoid search snippets, instalments and trade-in prices. The server will rank the offers. If the market is unclear ask for clarification.`;
}

function reject(message: string): never {
  throw new RunError("unverified", message);
}

// Match a complete money token so ₹12 cannot be cited from a page showing ₹120.
const money = /(?:₹|INR|Rs\.?|USD|US\$|\$|€|EUR|£|GBP)\s*(?:\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?!\d|[.,]\d)/gi;
const capacity = /\b(\d+)\s*([gt]b)\b/gi;
const variantWords = (text: string): string[] =>
  normalize(text).toLowerCase().replace(capacity, "$1$2").match(/[\p{L}\p{N}]+/gu) ?? [];

// Prefer a price near the requested item over a cart total or the first
// unrelated promotion. The chosen excerpt is still subject to verification.
function relevantPrice(text: string, task: string) {
  const terms = new Set(variantWords(task).filter(word => word.length >= 3));
  let best = -1, score = -1;
  for (const match of text.matchAll(money)) {
    if (!/[1-9]/.test(match[0])) continue;
    const offset = match.index!;
    const nearby = new Set(variantWords(text.slice(Math.max(0, offset - 80), offset + 80)));
    const value = [...nearby].filter(word => terms.has(word)).length;
    if (value > score) { best = offset; score = value; }
  }
  return best;
}
function offerFrom(c: Citation, source: Source, task: string, text: string) {
  const product = normalize(c.product || "");
  const price = normalize(c.price || "");
  const quote = normalize(source.quote);
  const host = new URL(source.url).hostname.replace(/^www\./, "").replace(/\.$/, "");
  if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com)$/.test(host)) {
    reject("Visit the seller directly. A search result cannot verify a price.");
  }
  const offset = text.indexOf(quote);
  const token = [...text.matchAll(money)].find(m => m[0] === price && m.index! >= offset && m.index! + price.length <= offset + quote.length);
  const position = quote.toLowerCase().indexOf(product.toLowerCase());
  if (!product || !token || position < 0 || Math.abs(offset + position - token.index!) > product.length + 80) {
    reject("Each price source must show the product and the complete price with currency together.");
  }
  const after = text.slice(token.index! + price.length, token.index! + price.length + 24);
  const before = text.slice(Math.max(0, token.index! - 24), token.index!);
  if (/^\s*(?:\/\s*(?:mo|month|week)|per month|monthly|EMI)/i.test(after) || /(?:EMI|trade[ -]?in|save|discount)\s*(?:from|of|up to)?\s*$/i.test(before)) {
    reject("Use the full purchase price rather than instalments or discounts.");
  }
  const productWords = variantWords(product);
  const taskWords = new Set(variantWords(task));
  const sizes = [...taskWords].filter(w => /^\d+[gt]b$/.test(w));
  if (sizes.length === 1 && !productWords.includes(sizes[0])) reject("Check the requested storage capacity in the quoted product.");
  const variants = ["pro", "max", "mini", "plus", "ultra", "lite"];
  if (!productWords.some(word => /\p{L}/u.test(word) && word.length >= 2 && !variants.includes(word) && taskWords.has(word))) {
    reject("The quoted product does not match the requested item.");
  }
  const modelNumbers = [...taskWords].filter(w => /^\d{2,}$/.test(w));
  if (modelNumbers.length === 1 && !productWords.includes(modelNumbers[0])) reject("Check the requested model number.");
  if (modelNumbers.length === 1 || sizes.length === 1) {
    const suffix = text.slice(offset + position + product.length, offset + position + product.length + 20);
    if (variants.some(v => taskWords.has(v) !== productWords.includes(v)) ||
        /^\s+(?:pro|max|mini|plus|ultra|lite|case|cover|charger)\b/i.test(suffix)) {
      reject("Check the requested product variant and exclude accessories.");
    }
  }
  const amount = Number(price.replace(/[^\d.]/g, "").replace(/^\./, ""));
  if (!Number.isFinite(amount) || amount <= 0) reject("A positive, comparable price is required.");
  const unit = price.replace(/[\d,.\s]/g, "").toUpperCase();
  const currency = ({ "₹": "INR", RS: "INR", "US$": "USD", "€": "EUR", "£": "GBP" } as Record<string, string>)[unit] ?? unit;
  return { product, price, currency, amount, host, url: source.url };
}

// Only actual observations enter this per-run buffer. Model output and tool summaries
// cannot register a source. Persist just the accepted excerpts alongside the result.
export class Evidence {
  private pages: (Page & { links: { url: string; name: string }[] })[] = [];
  constructor(private run: Run) {}

  observe(page: Page) {
    if (page.issue || pageProblem(page)) return;
    try { validateUrl(page.url, this.run.config.allowedDomains); }
    catch { return; }
    const links = [];
    for (const { href, name } of page.elements ?? []) {
      if (!href) continue;
      try {
        const url = validateUrl(new URL(href, page.url).href, this.run.config.allowedDomains).href;
        links.push({ url, name: normalize(name ?? "") });
      } catch { /* Invalid or out-of-scope destinations cannot substantiate an article. */ }
    }
    this.pages.push({ url: page.url, title: page.title.slice(0, 200), text: normalize(page.text), links });
  }

  // The normal step history contains actions, not previous observations. Keep a
  // few verbatim snippets available when comparing pages across multiple turns.
  snippets() {
    const policy = evidencePolicy(this.run.task);
    if (policy.kind === "ordinary") return;
    const excerpts = new Map<string, string>();
    for (const page of this.pages.slice().reverse()) {
      if (excerpts.has(page.url) || page.url.length > 500) continue;
      const index = policy.kind === "price" ? relevantPrice(page.text, this.run.task) : 0;
      if (index >= 0) excerpts.set(page.url, page.text.slice(Math.max(0, index - 140), index + 140));
      if (excerpts.size === 4) break;
    }
    return Array.from(excerpts, ([url, quote]) => ({ url, quote }));
  }

  verify(result: unknown, sources: unknown): { result: unknown; sources?: Source[] } {
    const policy = evidencePolicy(this.run.task);
    if (policy.kind === "research" && (result == null || typeof result === "string" && !result.trim() ||
        typeof result === "object" && !Object.keys(result).length)) reject("Provide a non-empty answer from the source.");
    if (policy.kind === "ordinary" && sources === undefined) {
      if (!this.pages.length && !this.run.approvals.some(a => a.answer)) reject("No readable page was observed. Visit an allowed source or report failure.");
      return { result };
    }
    // A structured article can also be cited directly from a listing. Require
    // the date near the headline and the URL to be a visible link on that page.
    const story = article.safeParse(result);
    if (policy.kind === "research" && story.success) {
      const title = normalize(story.data.title);
      const date = normalize(story.data.date);
      const link = new URL(story.data.link).href;
      for (const page of this.pages) {
        if (page.url !== link && !page.links.some(l => l.url === link && l.name.includes(title))) continue;
        const start = page.text.indexOf(title);
        if (start < 0) continue;
        const dateIndex = page.text.indexOf(date, Math.max(0, start - 60));
        if (dateIndex < 0 || dateIndex > start + title.length + 140) continue;
        const quote = page.text.slice(Math.min(start, dateIndex), Math.max(start + title.length, dateIndex + date.length));
        return { result, sources: [{ url: page.url, title: page.title, quote }] };
      }
      reject("The article title, date and link must match an observed listing or article.");
    }
    const parsed = z.array(citation).min(1).max(12).safeParse(sources);
    if (!this.pages.length || !parsed.success) {
      reject("Unable to verify the result. Open a readable source and include sources with exact URLs and visible quotes.");
    }
    const pages = parsed.data.map(c => {
      const quote = normalize(c.quote);
      const page = this.pages.find(p => p.url === c.url && p.text.includes(quote));
      if (!page) reject("A citation did not match visible text on a visited page. Check the URL and exact quote.");
      return page;
    });
    const checked = pages.map((page, i) => ({ url: page.url, title: page.title, quote: normalize(parsed.data[i].quote) }));
    if (policy.kind !== "price") return { result, sources: checked };
    const offers = parsed.data.map((c, i) => offerFrom(c, checked[i], this.run.task, pages[i].text)).sort((a, b) => a.amount - b.amount);
    if (new Set(offers.map(o => o.host)).size < policy.minimumSites) {
      reject(`Unable to compare prices. Check at least ${policy.minimumSites} distinct seller hosts.`);
    }
    if (offers.some(o => o.currency !== offers[0].currency || o.product.toLowerCase() !== offers[0].product.toLowerCase())) {
      reject("Compare the same product in one currency.");
    }
    const summary = offers.length > 1 ? "Lowest price among the cited listings" : "Observed listing price";
    return { result: { summary: `${summary} for ${offers[0].product} is ${offers[0].price}.`, offers }, sources: checked };
  }
}
