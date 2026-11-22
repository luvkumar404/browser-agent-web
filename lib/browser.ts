import { chromium, type Browser, type Page } from "playwright";
import { assertSafeUrl } from "./safety";
import { DEMO_URL, demoHtml } from "./demo";
import type { Run } from "./types";

export async function openBrowser(run: Run) {
  let browser: Browser;
  try { browser = await chromium.launch({ headless: true }); }
  catch { throw new Error("Chromium is not available. Run npx playwright install chromium, then try again."); }
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, acceptDownloads: false, serviceWorkers: "block" });
    let writesAllowed = false;
    await context.routeWebSocket("**/*", ws => ws.close());
    await context.route("**/*", async route => {
      const request = route.request();
      try {
        if (run.mode === "demo") {
          if (request.url() === DEMO_URL) return await route.fulfill({ contentType: "text/html", body: demoHtml });
          return await route.abort();
        }
        if (!["GET", "HEAD", "OPTIONS"].includes(request.method()) && !writesAllowed) return await route.abort();
        await assertSafeUrl(request.url(), run.config.allowedDomains);
        // Fetch redirects individually so each target is inspected before any request.
        const response = await route.fetch({ maxRedirects: 0, timeout: 15000 });
        if ([301, 302, 303, 307, 308].includes(response.status())) {
          const location = response.headers()["location"];
          if (location) await assertSafeUrl(new URL(location, request.url()).href, run.config.allowedDomains);
        }
        if (/attachment/i.test(response.headers()["content-disposition"] || "")) return await route.abort();
        await route.fulfill({ response });
      } catch { await route.abort().catch(() => {}); }
    });
    const page = await context.newPage();
    context.on("page", popup => { if (popup !== page) void popup.close(); });
    page.on("dialog", dialog => void dialog.dismiss());
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(20000);
    return { browser, page, allowWrites: (allowed: boolean) => { writesAllowed = allowed; } };
  } catch (error) { await browser.close(); throw error; }
}

export async function snapshot(page: Page) {
  const content = await page.evaluate(() => {
    document.querySelectorAll("[data-agent-id]").forEach(el => el.removeAttribute("data-agent-id"));
    const elements = [...document.querySelectorAll("a[href],button,input,textarea,select,[role=button],[role=link]")]
      .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; })
      .sort((a, b) => { const ar = a.getBoundingClientRect(); const br = b.getBoundingClientRect(); return (ar.top >= 0 && ar.top < innerHeight ? 0 : 1) - (br.top >= 0 && br.top < innerHeight ? 0 : 1); })
      .slice(0, 100).map((el, i) => {
        el.setAttribute("data-agent-id", String(i + 1));
        return { id: i + 1, tag: el.tagName.toLowerCase(), name: (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 150), type: el.getAttribute("type"), href: el.getAttribute("href"), options: el instanceof HTMLSelectElement ? [...el.options].map(o => ({ value: o.value, label: o.label })) : undefined };
      });
    // Form values are deliberately omitted from observations.
    return { elements, text: document.body.innerText.slice(0, 10000), scrollY: window.scrollY };
  });
  return { url: page.url(), title: await page.title(), ...content };
}
