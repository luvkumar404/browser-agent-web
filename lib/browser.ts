import { setTimeout as delay } from "node:timers/promises";
import { hasPrice, pageProblem, RunError } from "./reliability";
import { chromium, errors, type Browser, type Page } from "playwright";
import { waitSchema } from "./validation";
import { egressProxy } from "./egress";
import { assertSafeUrl } from "./safety";
import { DEMO_URL, demoHtml } from "./demo";
import type { Run } from "./types";

export async function openBrowser(run: Run) {
  let browser: Browser;
  const proxy = run.mode === "live" ? await egressProxy(run.config.allowedDomains) : undefined;
  try {
    browser = await chromium.launch({
      headless: true, timeout: Math.min(run.config.timeoutMs, 30000),
      proxy: proxy && { server: proxy.server },
      args: ["--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    });
    if (proxy) browser.once("disconnected", proxy.close);
  }
  catch { proxy?.close(); throw new Error("Chromium is not available. Run npx playwright install chromium, then try again."); }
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
      } catch (error) {
        // Preserve transient transport failures across the routing boundary.
        const code = error instanceof errors.TimeoutError ? "timedout"
          : error instanceof Error && /ECONNRESET/.test(error.message) ? "connectionreset" : "failed";
        await route.abort(code).catch(() => {});
      }
    });
    const page = await context.newPage();
    let documentStatus: number | undefined;
    page.on("response", response => {
      if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
        documentStatus = response.status();
      }
    });
    context.on("page", popup => { if (popup !== page) void popup.close(); });
    page.on("dialog", dialog => void dialog.dismiss());
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(20000);
    return { browser, page, status: () => documentStatus, allowWrites: (allowed: boolean) => { writesAllowed = allowed; } };
  } catch (error) { await browser.close(); throw error; }
}

type AriaNode = {
  role: string; name?: string; placeholder?: string; text?: string; ref?: string; url?: string;
  box?: { x: number; y: number; width: number; height: number };
  children?: (AriaNode | string)[];
  disabled?: boolean; checked?: boolean | "mixed"; expanded?: boolean;
};
const interactiveRoles = new Set([
  "button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox",
  "switch", "spinbutton", "slider", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "treeitem",
]);

export async function snapshot(page: Page) {
  // A form submission can replace the document before the new body is attached.
  try {
    const ready = await page.waitForFunction(
      () => document.body !== null || document.contentType !== "text/html",
      undefined, { timeout: 3000 },
    );
    await ready.dispose();
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
  }

  const url = page.url();
  const info = await page.evaluate(() => ({
    title: document.title, scrollY: window.scrollY, width: innerWidth, height: innerHeight, hasBody: !!document.body,
    busy: Array.from(document.querySelectorAll('[aria-busy="true"], [role="progressbar"]:not([aria-valuenow])'))
      .some(el => el.getClientRects().length && getComputedStyle(el).visibility === "visible") || undefined,
  }));
  const tree = info.hasBody ? await page.ariaSnapshotJSON({ mode: "ai", boxes: true, timeout: 3000 }) as AriaNode[] : [];
  const controls: { node: AriaNode; visible: boolean }[] = [];
  const headings: { name: string; visible: boolean }[] = [];
  const visibleText: string[] = [];
  const otherText: string[] = [];
  function visit(item: AriaNode | string, inViewport: boolean) {
    if (typeof item === "string") {
      (inViewport ? visibleText : otherText).push(item);
      return;
    }
    const { role, box, name, ref, children } = item;
    if (role === "iframe") return;
    const visible = box ? box.x < info.width && box.y < info.height &&
      box.x + box.width > 0 && box.y + box.height > 0 : inViewport;
    if (role === "heading" && name) headings.push({ name: name.slice(0, 150), visible });
    if (interactiveRoles.has(role) && ref && /^e[1-9]\d*$/.test(ref) && box?.width && box.height) {
      controls.push({ node: item, visible });
    }
    // Playwright includes current form values in the text/children of editable nodes.
    if (["textbox", "searchbox", "combobox", "listbox", "spinbutton", "slider"].includes(role)) return;
    if (children?.length) {
      for (const child of children) visit(child, visible);
    } else if (item.text || name) {
      visit(item.text || name!, visible);
    }
  }
  for (const node of tree) visit(node, true);
  const visibleFirst = (a: { visible: boolean }, b: { visible: boolean }) => Number(b.visible) - Number(a.visible);
  const elements = controls.sort(visibleFirst).slice(0, 100).map(({ node }) => ({
    id: Number(node.ref!.slice(1)), role: node.role,
    name: (node.name || node.placeholder || "").slice(0, 150),
    href: node.url?.slice(0, 2048), disabled: node.disabled, checked: node.checked, expanded: node.expanded,
    options: node.children?.filter((n): n is AriaNode => typeof n !== "string" && n.role === "option")
      .slice(0, 50).map(n => n.name?.slice(0, 100)),
  }));
  const text = visibleText.concat(otherText).join("\n").slice(0, 10000);
  if (url !== page.url()) throw new RunError("navigation", "The page changed during observation.");
  return { url, title: info.title, scrollY: info.scrollY, elements, text, busy: info.busy,
    headings: headings.sort(visibleFirst).slice(0, 12).map(h => h.name) };
}

export function observedTarget(page: Page, ids: Set<number>, id: number) {
  if (!ids.has(id)) throw new Error("Element is absent from the current observation. Choose a current ID.");
  return page.getByRef(`e${id}`);
}

export async function waitForCondition(page: Page, args: unknown, ids: Set<number>) {
  const condition = waitSchema.parse(args);
  const timeout = condition.timeoutMs ?? 5000;
  if (condition.condition === "navigation") {
    const from = page.url();
    const to = condition.url && new URL(condition.url).href;
    await page.waitForURL(url => to ? url.href === to : url.href !== from, { timeout, waitUntil: "domcontentloaded" });
    return;
  }
  if (condition.condition === "element") {
    const locator = "elementId" in condition ? observedTarget(page, ids, condition.elementId)
      : page.getByRole(condition.role, { name: condition.name });
    await locator.filter({ visible: true }).first().waitFor({ state: "visible", timeout });
    return;
  }
  await page.getByText(condition.text).filter({ visible: true }).first().waitFor({ state: "visible", timeout });
}

// A retry is allowed only for an explicit read-only navigation. Never replay a
// click, submission, approval, or challenge. Browser routing checks every request.
export async function navigate(page: Page, url: string, domains: string[], signal: AbortSignal, onRetry?: () => void) {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    await assertSafeUrl(url, domains);
    signal.throwIfAborted();
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded" });
      const status = response?.status() ?? 200;
      if (status < 400) return;
      if ([401, 403, 429].includes(status)) {
        throw new RunError("blocked", `Site refused access (HTTP ${status}). Choose another allowed source.`);
      }
      if (attempt || ![502, 503, 504].includes(status)) {
        throw new RunError("navigation", `Navigation returned HTTP ${status}. Check the URL or use another source.`);
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof RunError) throw error;
      const transient = error instanceof errors.TimeoutError || (error instanceof Error && /ERR_(CONNECTION_RESET|TIMED_OUT|NETWORK_CHANGED)/.test(error.message));
      if (attempt || !transient) {
        if (error instanceof errors.TimeoutError) throw new RunError("timeout", "Navigation timed out. Try another source.");
        throw new RunError("navigation", "The page could not be opened. Check the network and allowed domains.");
      }
    }
    onRetry?.();
    await delay(400, undefined, { signal });
  }
}

export async function observe(page: Page, status: () => number | undefined, signal: AbortSignal, expectPrice = false) {
  const delays = [250, 500, 1000, 1500];
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const observation = await snapshot(page);
      const issue = pageProblem(observation, status());
      // Storefronts can render a full header long before the product grid.
      const pending = issue === "blank" || issue === "loading" ||
        (!issue && expectPrice && !hasPrice(observation.text) && attempt < 3);
      if (!pending || attempt === delays.length) return { ...observation, issue, retries: attempt };
    } catch (error) {
      const navigating = error instanceof RunError && error.code === "navigation" ||
        error instanceof Error && /Execution context was destroyed|Cannot find context with specified id/.test(error.message);
      if (attempt === delays.length || !navigating) throw error;
    }
    // Let asynchronous content render without reloading the URL or submitting again.
    await delay(delays[attempt], undefined, { signal });
  }
}
