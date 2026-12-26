import type { Case } from "./metrics";

const books = "https://books.toscrape.com/";
const shop = "https://www.scrapingcourse.com/";
const first = "https://example.com/";
const second = "https://example.org/";
const third = "https://example.net/";

function read(id: string, url: string, task: string, expected: string, difficulty: Case["difficulty"] = "easy"): Case {
  return { id, difficulty, url, task: task + " Return just the answer as a string.",
    check: run => typeof run.result === "string" && run.result.trim().toLowerCase() === expected.toLowerCase() };
}

function price(id: string, url: string, product: string, currency: string, amounts: number[],
  pages?: Case["pages"]): Case {
  const urls = pages ? Object.keys(pages) : [url];
  const task = urls.length === 1 ? `Find the listed price of ${product} on this test shop.`
    : `Compare prices for ${product} on ${urls.length} sites: ${urls.join(", ")}. Use navigate for each page and return all offers as JSON.`;
  return { id, url, task, pages, difficulty: urls.length === 1 ? "medium" : "hard",
    check(run) {
      const offers = (run.result as { offers?: { product: string; amount: number; currency: string; url: string }[] })?.offers;
      return run.sources?.length === urls.length && Array.isArray(offers) && offers.length === urls.length &&
        offers.every((o, i) => o.product.toLowerCase() === product.toLowerCase() && o.currency === currency &&
          o.amount === amounts[urls.indexOf(o.url)] && (!i || o.amount >= offers[i - 1].amount));
    } };
}

const form = `<form onsubmit="event.preventDefault(); if (this.city.value==='Lima' && this.size.value==='Large') document.body.innerText='Saved QZ-842'">
  <label>City<input name="city" required></label>
  <label>Size<select name="size"><option>Small</option><option>Large</option></select></label>
  <button>Submit form</button></form>`;
const search = `<form onsubmit="event.preventDefault(); if (this.query.value==='canvas') document.body.innerHTML='<h1>Results</h1><p>Harbor Tote</p><p>Sand Tote</p>'">
  <label>Search catalog<input name="query" type="search"></label><button>Search</button></form>`;

export const tasks: Case[] = [
  read("example-heading", first, "Read the main heading of the example page.", "Example Domain"),
  read("books-first", books, "Read the first book title in the catalog.", "A Light in the Attic"),
  read("quotes-js", "https://quotes.toscrape.com/js/", "Who wrote the second quote? Copy the author exactly.", "J.K. Rowling"),
  read("countries", "https://www.scrapethissite.com/pages/simple/", "Read the total number of listed countries as digits.", "250"),
  read("selenium", "https://www.selenium.dev/selenium/web/web-form.html", "Read the exact label of the already selected radio button.", "Checked radio"),
  read("search-results", shop + "ecommerce/?s=hoodie&post_type=product", "Report the first product title from these search results.", "Eos V-Neck Hoodie"),
  read("laptop-model", "https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops",
    "Read the model code only for the first Asus VivoBook from its full description.", "X441NA-GA190", "medium"),
  price("book-price", books + "catalogue/a-light-in-the-attic_1000/index.html", "A Light in the Attic", "GBP", [51.77]),
  price("rupee-price", "https://automationexercise.com/product_details/1", "Blue Top", "INR", [500]),
  price("js-price", shop + "javascript-rendering/", "Chaz Kangeroo Hoodie", "$", [52]),
  price("grid-price", shop + "ecommerce/", "Adrienne Trek Jacket", "$", [57]),
  price("scroll-grid", shop + "infinite-scrolling/", "Hero Hoodie", "$", [54]),
  {
    ...read("catalog-search", first, "Search the catalog for canvas and return the first result title.", "Harbor Tote", "medium"),
    pages: { [first]: search },
    check: r => r.result === "Harbor Tote" && r.steps.some(s => s.action.tool === "type" && s.action.args.text === "canvas" && s.result?.success),
  },
  {
    id: "approved-form", url: first, pages: { [first]: form }, difficulty: "medium",
    task: "Fill City with Lima, choose size Large and submit the test form. Return only the confirmation code as a string.",
    check: r => r.result === "QZ-842" && r.approvals.length >= 3 && r.approvals.every(a => a.decision === "approved"),
  },
  price("three-shops", first, "Cedar Lamp", "$", [45, 39, 48], {
    [first]: "<h1>Cedar Lamp</h1><p>$45</p>", [second]: "<article>Cedar Lamp $39</article>", [third]: "Cedar Lamp $48",
  }),
  price("delayed-variant", first, "Atlas Pro 256GB", "INR", [17999, 18999, 16999], {
    [first]: '<main aria-busy="true">Loading products…</main><script>setTimeout(()=>document.body.innerText="Atlas Pro 256GB ₹17,999",1100)</script>',
    [second]: "<p>Atlas Pro 128GB ₹12,999</p><p>Atlas Pro 256GB ₹18,999</p>",
    [third]: "<p>Atlas Pro 256GB ₹16,999</p>",
  }),
];
