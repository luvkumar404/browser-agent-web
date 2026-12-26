import assert from "node:assert/strict";
import { test } from "node:test";
import { createRun } from "../lib/create-run";
import { Evidence, evidencePolicy } from "../lib/evidence";
import { actionSignature, approvalReason, pageProblem } from "../lib/reliability";
import { validateUrl } from "../lib/safety";

const task = "Find the cheapest price of iPhone 17 Pro in India";
const first = { url: "https://a.example/item", product: "iPhone 17 Pro", price: "₹1,34,900", quote: "iPhone 17 Pro ₹1,34,900" };
const second = { ...first, url: "https://b.example/item", price: "₹125,000", quote: "iPhone 17 Pro ₹125,000" };

function observed(...items: typeof first[]) {
  const evidence = new Evidence(createRun({ task }));
  for (const item of items) evidence.observe({ url: item.url, title: item.product, text: item.quote });
  return evidence;
}

test("unsupported current answers, blocked pages and fake citations fail closed", () => {
  const evidence = observed();
  for (const issue of ["blocked", "blank", "http_error"]) {
    evidence.observe({ url: first.url, title: first.product, text: first.quote, issue });
  }
  assert.throws(() => evidence.verify("It has not been released.", undefined), /Unable to verify/);
  assert.throws(() => evidence.verify("Lowest price", [first, second]), /Unable to verify/);
  const real = observed(first, second);
  assert.throws(() => real.verify({}, [first, { ...second, url: "https://invented.example/" }]), /citation/);
  assert.throws(() => real.verify({}, [first, { ...second, quote: "iPhone 17 Pro ₹100" }]), /citation/);
  assert.throws(() => real.verify({}, [first, { ...second, price: "₹125", quote: "iPhone 17 Pro ₹125" }]), /complete price/);
});

test("price comparison ranks the actual quoted offers and discards unsupported model prose", () => {
  const evidence = observed(first, second);
  const verified = evidence.verify("The phone has not been released.", [first, second]);
  const result = verified.result as { summary: string; offers: { url: string; amount: number }[] };
  assert.match(result.summary, /₹125,000/);
  assert.equal(result.offers[0].url, second.url);
  assert.deepEqual(result.offers.map(o => o.amount), [125000, 134900]);
  assert.equal(verified.sources?.length, 2);
  assert.equal(evidencePolicy("Compare prices on three different websites").minimumSites, 3);
});

test("comparisons reject the same store twice, mixed currencies, financing and search snippets", () => {
  const cases: [typeof first, RegExp][] = [
    [{ ...second, url: "https://www.a.example/item2" }, /distinct seller/],
    [{ ...second, price: "$999", quote: "iPhone 17 Pro $999" }, /currency/],
    [{ ...second, quote: second.quote + " per month" }, /instalments/],
    [{ ...second, url: "https://www.bing.com/search?q=phone" }, /seller directly/],
    [{ ...second, product: "iPhone 16 Pro", quote: "iPhone 16 Pro ₹125,000" }, /model number/],
    [{ ...second, product: "iPhone 17", quote: "iPhone 17 ₹125,000" }, /variant/],
    [{ ...second, quote: "iPhone 17 Pro Max ₹125,000" }, /variant/],
    [{ ...second, product: "17 Pro" }, /requested item/],
  ];
  for (const [alternative, reason] of cases) {
    assert.throws(() => observed(first, alternative).verify({}, [first, alternative]), reason);
  }
});

test("research requires a quote from an allowed and actually observed URL", () => {
  const e = new Evidence(createRun({ task: "Find the latest browser news", config: { allowedDomains: ["news.example"] } }));
  const url = "https://news.example/articles";
  const source = { url, quote: "New Web APIs" };
  e.observe({ url: first.url, title: "News", text: source.quote });
  assert.throws(() => e.verify("Answer", [{ ...source, url: first.url }]));
  e.observe({ url, title: "Articles", text: "New  Web\nAPIs" });
  assert.throws(() => e.verify("", [source]), /non-empty/);
  assert.deepEqual(e.verify("Answer", [source]).sources, [{ ...source, title: "Articles" }]);
});

test("classifies loading, challenge, non-success and readable documents", () => {
  const content = { url: "https://store.example/", title: "Store", text: "Loading…" };
  assert.equal(pageProblem(content), "blank");
  assert.equal(pageProblem({ ...content, text: "Verify you are human" }), "blocked");
  assert.equal(pageProblem(content, 403), "blocked");
  assert.equal(pageProblem(content, 503), "http_error");
  assert.equal(pageProblem({ ...content, text: "Phones" }), undefined);
});

test("loop detection tolerates scrolling progress and ignores argument order", () => {
  const action = { tool: "scroll", args: { amount: 100, direction: "down" }, summary: "Next" };
  const page = { url: first.url, text: "Content", title: "Store", scrollY: 0 };
  assert.equal(actionSignature(action, page), actionSignature({ ...action, args: { direction: "down", amount: 100 } }, page));
  assert.notEqual(actionSignature(action, page), actionSignature(action, { ...page, scrollY: 100 }));
  assert.notEqual(actionSignature(action, page), actionSignature(action, { ...page, text: "New content" }));
});

test("approval limits are bounded and important actions carry an explicit warning", () => {
  for (const approvalTimeoutMs of [0, 4999, 300001]) assert.throws(() => createRun({ task, config: { approvalTimeoutMs } }));
  assert.equal(createRun({ task, config: { approvalTimeoutMs: 15000 } }).config.approvalTimeoutMs, 15000);
  assert.match(approvalReason({ tool: "click", summary: "", args: {} }, "Place order"), /purchase/);
  assert.match(approvalReason({ tool: "type", summary: "", args: { submit: true } }, ""), /submit/);
});

test("denylist covers mixed case, absolute domains and subdomains", () => {
  const previous = process.env.BROWSER_DENIED_DOMAINS;
  process.env.BROWSER_DENIED_DOMAINS = "Example.COM.";
  try {
    assert.throws(() => validateUrl("https://www.example.com./"), /blocked/);
    assert.throws(() => validateUrl("https://example.com/"), /blocked/);
    assert.doesNotThrow(() => validateUrl("https://otherexample.com/"));
  } finally {
    if (previous === undefined) delete process.env.BROWSER_DENIED_DOMAINS;
    else process.env.BROWSER_DENIED_DOMAINS = previous;
  }
});

test("article citations require matching text, date and a real link even when the model omits sources", () => {
  const evidence = new Evidence(createRun({ task: "Find the most recent article on the blog" }));
  const url = "https://blog.example/posts/";
  const story = { title: "Browser tools", date: "March 12, 2026", link: url + "tools/" };
  evidence.observe({ url, title: "Articles", text: "Browser tools\nA. Author\nMarch 12, 2026", elements: [
    { href: "tools/", name: story.title }, { href: "other/", name: "Another article" },
  ] });
  assert.equal(evidence.verify(story, undefined).sources?.[0].url, url);
  assert.throws(() => evidence.verify({ ...story, link: url + "other/" }, undefined), /must match/);
  assert.throws(() => evidence.verify({ ...story, date: "January 2024" }, undefined), /must match/);
  assert.throws(() => evidence.verify({ ...story, link: url + "invented/" }, undefined), /must match/);
});

test("shopping evidence favors relevant offers and keeps model and capacity checks independent", () => {
  const e = new Evidence(createRun({ task: "Find the price of iPhone 17 Pro 256 GB" }));
  const offer = { ...first, product: "iPhone 17 Pro 256GB", quote: "iPhone 17 Pro 256GB ₹1,34,900" };
  const other = { ...first, product: "iPhone 17 Pro 128GB", quote: "iPhone 17 Pro 128GB ₹1,34,900" };
  const wrongModel = { ...first, product: "iPhone 16 Pro 256GB", quote: "iPhone 16 Pro 256GB ₹1,34,900" };
  const text = ["Cart total ₹0", "Speaker ₹500", "Other products ".repeat(30), offer.quote, other.quote, wrongModel.quote].join("\n");
  e.observe({ url: first.url, title: "Shop", text });
  assert.ok(e.snippets()?.[0].quote.includes(offer.quote));
  assert.throws(() => e.verify({}, [other]), /capacity/);
  assert.throws(() => e.verify({}, [wrongModel]), /model number/);
  assert.equal(e.verify({}, [offer]).sources?.[0].quote, offer.quote);
});

test("unsettled storefronts are not evidence and challenges take precedence", () => {
  const page = { url: first.url, title: "Store", text: "Cart $0.00\nEnable JavaScript to see products" };
  assert.equal(pageProblem(page), "loading");
  assert.equal(pageProblem({ ...page, text: page.text + "\nProduct $25" }), undefined);
  assert.equal(pageProblem({ ...page, busy: true, text: "Verify you are human" }), "blocked");
  const evidence = observed(second);
  evidence.observe({ ...page, text: first.quote, issue: "loading" });
  assert.throws(() => evidence.verify({}, [first, second]), /citation/);
});
