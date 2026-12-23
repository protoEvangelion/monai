/* Monai Amazon bookmarklet.
 *
 * Run on https://www.amazon.com/cpe/yourpayments/transactions while signed in.
 * It reads the payments table from the DOM (never fetches that URL — Amazon
 * logs "Ajax request to same page detected"), paginates by clicking Next Page,
 * fetches each order's detail page, then hands the result to Monai by
 * navigating to /amazon-import with the payload in the URL fragment.
 *
 * The fragment is never sent to a server, so nothing large or sensitive lands
 * in a request log. No extension, no token, no CORS: it is a top-level
 * navigation, so the normal Clerk session applies.
 *
 * Keep this file free of line comments: it is inlined into a javascript: URL,
 * where a raw newline inside a line comment would truncate the script.
 */
(async () => {
  /* Baked in when the link is generated, so the bookmark points at whichever
   * host you dragged it from — localhost while developing, production otherwise.
   * It cannot be read from localStorage at runtime: this runs on amazon.com, and
   * localStorage is per-origin, so Amazon's storage knows nothing about Monai. */
  const MONAI_ORIGIN = "@@MONAI_ORIGIN@@";
  /* Baked in by the setup page: the oldest unreviewed Amazon charge that still
   * has no note (YYYY-MM-DD), or null when nothing is waiting. Paging stops
   * once the list reaches it, so a run no longer walks back over 200 orders
   * that are already noted. */
  const STOP_BEFORE = "@@STOP_BEFORE@@";
  /* Bank rows can post a few days after Amazon's charge date (the matcher
   * allows 3), so keep scraping a little past the cutoff to be safe. */
  const STOP_SLACK_DAYS = 4;
  /* Stamped into the badge so a screenshot shows which build is running: a
   * bookmark dragged before a fix keeps the old script, and without this the
   * only way to tell was to guess from behaviour. */
  const BUILD = "20261223";
  const MAX_UNIQUE_ORDERS = 200;
  const DELAY_MS = 400;
  const PAGE_WAIT_MS = 12000;

  const stopDate = (() => {
    if (typeof STOP_BEFORE !== "string" || !STOP_BEFORE) return null;
    const parsed = new Date(`${STOP_BEFORE}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return null;
    parsed.setDate(parsed.getDate() - STOP_SLACK_DAYS);
    return parsed;
  })();

  const paymentTime = (dateText) => {
    if (!dateText) return null;
    const parsed = new Date(dateText);
    return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
  };

  const reachedCutoff = (rows, cutoff = stopDate) => {
    if (!cutoff) return false;
    const limit = cutoff.getTime();
    let oldest = null;
    for (const row of rows) {
      const time = paymentTime(row.payment_date);
      if (time === null) continue;
      if (oldest === null || time < oldest) oldest = time;
    }
    return oldest !== null && oldest <= limit;
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const badge = document.createElement("div");
  badge.style.cssText = [
    "position:fixed",
    "z-index:2147483647",
    "right:16px",
    "bottom:16px",
    "max-width:320px",
    "padding:12px 14px",
    "border-radius:12px",
    "background:#0f172a",
    "color:#e2e8f0",
    "font:600 12px/1.5 ui-sans-serif,system-ui,sans-serif",
    "box-shadow:0 12px 32px rgba(0,0,0,.35)",
  ].join(";");
  badge.textContent = `Monai ${BUILD}: starting…`;
  document.body.appendChild(badge);
  const say = (text, link) => {
    badge.textContent = `Monai ${BUILD}: ${text}`;
    if (link) {
      const anchor = document.createElement("a");
      anchor.href = link;
      anchor.textContent = "Open payment frame →";
      anchor.style.cssText =
        "display:block;margin-top:8px;color:#7dd3fc;font-weight:700;text-decoration:underline;cursor:pointer";
      badge.appendChild(anchor);
    }
  };

  const fail = (message) => {
    badge.style.background = "#7f1d1d";
    badge.textContent = `Monai ${BUILD}: ${message}`;
    console.error("[monai-amazon]", message);
  };

  const uniqueOrderCount = (rows) => new Set(rows.map((row) => row.order_id)).size;

  const stripTags = (value) =>
    value
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const parseAmountCents = (amount) => {
    const sign = amount.includes("-") ? -1 : 1;
    const numeric = amount.replace(/[^0-9.]/g, "");
    return Math.abs(Math.round(Number(numeric) * 100 * sign));
  };

  /* Amazon renders the payments table in the top document on some accounts and
   * inside a same-origin iframe on others, so every lookup walks all readable
   * documents. Cross-origin frames are counted for the diagnostics but cannot
   * be read. */
  const readableDocuments = () => {
    const documents = [document];
    let frames = 0;
    let readableFrames = 0;

    for (const frame of document.querySelectorAll("iframe")) {
      frames += 1;
      try {
        const inner = frame.contentDocument;
        if (inner && inner.body) {
          documents.push(inner);
          readableFrames += 1;
        }
      } catch {
        /* cross-origin */
      }
    }

    return { documents, frames, readableFrames };
  };

  /* A cross-origin frame's content is unreadable, but its src attribute is not.
   * If the payments table lives in one, hand the user a link to it — opened
   * directly it becomes the top document, which this script can read. */
  const frameSources = () => {
    const frames = [];
    for (const frame of document.querySelectorAll("iframe")) {
      const raw = frame.getAttribute("src");
      if (!raw) continue;
      let resolved = raw;
      try {
        resolved = new URL(raw, location.href).href;
      } catch {
        /* keep raw */
      }
      let readable = false;
      try {
        readable = Boolean(frame.contentDocument && frame.contentDocument.body);
      } catch {
        readable = false;
      }
      frames.push({ src: resolved, readable });
    }
    return frames;
  };

  /* The frame that most likely holds the payments table. */
  const paymentFrame = () => {
    const unreadable = frameSources().filter((frame) => !frame.readable);
    const byUrl = unreadable.find((frame) =>
      /yourpayments|payment|transactions|order|history|activity/i.test(frame.src),
    );
    if (byUrl) return byUrl;
    // No hint in the URL, but a lone unreadable frame is almost certainly it.
    return unreadable.length === 1 ? unreadable[0] : undefined;
  };

  const orderLinks = () => {
    const links = [];
    for (const doc of readableDocuments().documents) {
      for (const link of doc.querySelectorAll('a[href*="orderID" i], a[href*="orderId" i]')) {
        links.push(link);
      }
    }
    return links;
  };

  const orderIdFromHref = (href) => {
    const match = String(href).match(/[?&]orderI[dD]=([^&#]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  };

  const AMOUNT_RE = /[-+]?\$[\d,]+\.\d{2}/;
  // No \b anchors: cells concatenate without spaces, so the month often follows
  // a digit ("Order #111-1111111-1111111Nov 12, 2026") and has no word boundary.
  const PAYMENT_DATE_RE = /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}/;
  // Amazon order numbers are 3-7-7 (111-7199840-3145824) or the digital D01 form.
  // Anchoring the groups matters: the row text runs straight into the amount
  // ("...3145824-$23.54"), so a loose [A-Za-z0-9-]+ swallows the trailing dash.
  const ORDER_ID_TEXT_RE = /Order\s*#\s*([A-Z0-9]{3}-[A-Z0-9]{7}-[A-Z0-9]{7})/i;

  /* Walk up from the order link until an ancestor looks like a single payment
   * row: it has an amount and is still small. Requiring "Order #" was too
   * strict — the label varies by locale and layout. */
  const rowTextFor = (link) => {
    let node = link;
    for (let depth = 0; depth < 12 && node; depth++) {
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text.length > 0 && text.length < 600 && AMOUNT_RE.test(text)) return text;
      node = node.parentElement;
    }
    return "";
  };

  /* The 2026 wallet app renders each payment as a React Native Web anchor whose
   * href is just "#", so there is no orderID link to follow: the order number
   * lives in the row's text ("Order #111-7199840-3145824"). Every row also
   * carries data-testid="transaction-link". */
  const transactionTestIdRows = () => {
    const rows = [];
    for (const doc of readableDocuments().documents) {
      for (const node of doc.querySelectorAll('[data-testid="transaction-link"]')) {
        const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!text || text.length > 600) continue;
        const orderId = text.match(ORDER_ID_TEXT_RE)?.[1];
        const amountMatch = text.match(AMOUNT_RE);
        if (!orderId || !amountMatch) continue;
        rows.push({ orderId, text, amountMatch });
      }
    }
    return rows;
  };

  const firstOrderKey = () => {
    const link = orderLinks()[0];
    if (link) {
      const orderId = orderIdFromHref(link.href);
      const amount = rowTextFor(link).match(AMOUNT_RE)?.[0] || "";
      return `${orderId}:${parseAmountCents(amount)}`;
    }
    const row = transactionTestIdRows()[0];
    if (!row) return null;
    return `${row.orderId}:${parseAmountCents(row.amountMatch[0])}`;
  };

  const parsePaymentsFromDom = () => {
    const rows = [];
    const seen = new Set();

    for (const link of orderLinks()) {
      const orderId = orderIdFromHref(link.href);
      if (!orderId) continue;

      const text = rowTextFor(link);
      const amountMatch = text.match(AMOUNT_RE);
      if (!amountMatch) continue;

      const amountCents = parseAmountCents(amountMatch[0]);
      const key = `${orderId}:${amountCents}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push({
        order_id: orderId,
        href: link.href,
        amount_cents: amountCents,
        payment_date: text.match(PAYMENT_DATE_RE)?.[0] || null,
      });
    }

    for (const row of transactionTestIdRows()) {
      const amountCents = parseAmountCents(row.amountMatch[0]);
      const key = `${row.orderId}:${amountCents}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push({
        order_id: row.orderId,
        href: `https://www.amazon.com/gp/css/order-details?orderID=${row.orderId}`,
        amount_cents: amountCents,
        payment_date: row.text.match(PAYMENT_DATE_RE)?.[0] || null,
      });
    }

    return rows;
  };

  /* What the page actually looked like, so a failure is actionable instead of
   * "are you signed in?". */
  /* Everything needed to explain a failed scrape, sent to Monai as a page
   * rather than squeezed into a badge. */
  const collectDiagnostics = (reason) => {
    const { documents } = readableDocuments();
    const top = documents[0];
    const text = (top.body?.innerText || "").replace(/\s+/g, " ").trim();
    return {
      kind: "diagnostics",
      reason,
      url: location.href,
      title: top.title || "",
      textLength: text.length,
      frames: frameSources().map((frame) => ({
        src: frame.src.slice(0, 220),
        readable: frame.readable,
      })),
      links: [...top.querySelectorAll("a[href]")]
        .map((anchor) => (anchor.getAttribute("href") || "").slice(0, 120))
        .slice(0, 40),
      headings: [...top.querySelectorAll("h1, h2, h3")]
        .map((node) => (node.textContent || "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 15),
      excerpt: text.slice(0, 1500),
    };
  };

  const handOff = (payload) => {
    if (MONAI_ORIGIN.includes("@@")) {
      fail("this bookmark was not generated by Monai — drag it again from /amazon-import.");
      return false;
    }
    location.href = `${MONAI_ORIGIN}/amazon-import#${toBase64Url(JSON.stringify(payload))}`;
    return true;
  };

  const describePage = () => {
    const { documents, frames, readableFrames } = readableDocuments();
    const links = orderLinks().length;
    const title = (document.title || "").slice(0, 60);
    const bodyLength = documents.reduce((total, doc) => total + (doc.body?.innerText?.length ?? 0), 0);
    const samples = [...documents[0].querySelectorAll("a[href]")]
      .slice(0, 6)
      .map((anchor) =>
        (anchor.getAttribute("href") || "")
          .replace(/^https?:\/\/[^/]+/, "")
          .slice(0, 48),
      )
      .join(" , ");
    const sources = frameSources()
      .map((frame) => frame.src.replace(/^https?:\/\//, "").slice(0, 60))
      .join(" , ");
    return `orderID links: ${links} · iframes: ${frames} (${readableFrames} readable) · text: ${bodyLength} chars · title: "${title}"${sources ? ` · frame srcs: ${sources}` : ""}${samples ? ` · links: ${samples}` : " · links: none"}`;
  };

  /* The payments page is a Next.js app: the rows are React Native Web anchors
   * with href="#", so there is nothing to read from the DOM. The whole first
   * page of transactions ships as JSON in <script id="__NEXT_DATA__">, which is
   * both complete and far more stable than markup.
   *
   * Amazon renders a charge as a negative amount ("-$5.33"); parseAmountCents
   * returns absolute cents, which is what Monai stores for a charge. */
  const parseStatePayments = () => {
    const script = document.querySelector("script#__NEXT_DATA__");
    if (!script) return { payments: [], hasMore: false };

    let state;
    try {
      state = JSON.parse(script.textContent || "").props?.pageProps?.state
        ?.transactionResponseState;
    } catch {
      return { payments: [], hasMore: false };
    }

    const list = state?.visibleTransactionResponse?.transactionList;
    if (!Array.isArray(list)) return { payments: [], hasMore: false };

    return { payments: paymentsFromList(list), hasMore: Boolean(state?.hasMore) };
  };

  /* The page fetches further transactions as you go; the response shape is not
   * documented, so look for a transactionList anywhere inside it. */
  const findTransactionList = (node, depth = 0) => {
    if (!node || depth > 8) return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findTransactionList(child, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof node !== "object") return null;
    if (Array.isArray(node.transactionList)) return node.transactionList;
    for (const value of Object.values(node)) {
      const hit = findTransactionList(value, depth + 1);
      if (hit) return hit;
    }
    return null;
  };

  /* Click "next page" if there is one, otherwise scroll; whatever the page
   * fetches in response is captured on the way past. */
  const collectFurtherPages = async (maxPages, cutoff) => {
    const captured = [];
    const originalFetch = window.fetch;
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    const take = (text) => {
      if (!text || !text.includes("transactionList")) return;
      try {
        const list = findTransactionList(JSON.parse(text));
        if (list) captured.push(list);
      } catch {
        /* not JSON */
      }
    };

    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      try {
        take(await response.clone().text());
      } catch {
        /* body already used */
      }
      return response;
    };

    XMLHttpRequest.prototype.send = function patchedSend(...args) {
      this.addEventListener("load", () => take(this.responseText));
      return originalSend.apply(this, args);
    };

    try {
      for (let page = 0; page < maxPages; page += 1) {
        if (reachedCutoff(paymentsFromList(captured.flat()), cutoff)) break;
        const before = captured.length;
        const control = [...document.querySelectorAll('[role="button"], button, a')].find((el) =>
          /next page|load more|show more/i.test(
            `${el.getAttribute("aria-label") || ""} ${el.textContent || ""}`,
          ),
        );
        if (control) control.click();
        else scrollForMore();
        await sleep(2500);
        if (captured.length === before) break;
        say(`reading more payments… ${captured.length} extra page(s)`);
      }
    } finally {
      window.fetch = originalFetch;
      XMLHttpRequest.prototype.open = originalOpen;
      XMLHttpRequest.prototype.send = originalSend;
    }

    return captured.flat();
  };

  const paymentsFromList = (list) => {
    const payments = [];
    const seen = new Set();

    for (const item of list) {
      const signed = parseAmountCents(String(item.formattedAmount || ""));
      if (!signed) continue;

      const order = (item.orderData || [])[0] || {};
      const href = order.orderDetailsUrl || "";
      const orderId =
        orderIdFromHref(href) ||
        String(order.orderDisplayString || "").replace(/^Order\s*#/i, "").trim();
      if (!orderId) continue;

      const key = `${orderId}:${signed}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const method = item.paymentMethodDisplayStringData || {};
      const lastDigits = method.paymentMethodNumber?.lastDigits;

      payments.push({
        order_id: orderId,
        href: href || `https://www.amazon.com/gp/css/order-details?orderID=${orderId}`,
        amount_cents: signed,
        payment_date: item.formattedDate || null,
        payment_hint: [method.paymentMethodName, lastDigits ? `*${lastDigits}` : ""]
          .filter(Boolean)
          .join(" "),
        snippet: String(item.statementDescriptor || "").slice(0, 200),
      });
    }

    return payments;
  };

  const isDisabledControl = (el) =>
    Boolean(el.disabled) ||
    el.getAttribute("aria-disabled") === "true" ||
    /(^|\s)disabled(\s|$)/i.test(el.getAttribute("class") || "");

  /* The table and its pagination live in the same widget, and Amazon mounts that
   * widget inside a frame on some accounts. Searching only the top document
   * parsed page 1 and then silently stopped at 20 payments, so walk every
   * readable document and accept whatever wrapper Amazon uses today. */
  const findNextPageButton = () => {
    const selector = 'input[type="submit"], button, [role="button"], a';
    for (const doc of readableDocuments().documents) {
      const candidates = [...doc.querySelectorAll(selector)].filter(
        (el) => !isDisabledControl(el),
      );
      const byLabel = candidates.find((el) =>
        /next page|load more|show more/i.test(
          `${el.getAttribute("aria-label") || ""} ${el.textContent || ""} ${el.getAttribute("aria-labelledby") || ""}`,
        ),
      );
      if (byLabel) return byLabel;
      const byName = candidates.find((el) =>
        /DefaultNextPageNavigationEvent/i.test(
          `${el.getAttribute("name") || ""} ${el.getAttribute("href") || ""} ${el.getAttribute("onclick") || ""}`,
        ),
      );
      if (byName) return byName;
    }
    return null;
  };

  /* Some layouts load the next batch on scroll instead of a control. The wallet
   * app keeps the list in its own overflow container rather than the window, so
   * scrolling the window does nothing there — scroll every container that
   * actually overflows. */
  const scrollForMore = () => {
    for (const doc of readableDocuments().documents) {
      const view = doc.defaultView;
      try {
        if (doc === document) window.scrollTo(0, doc.body?.scrollHeight ?? 0);
        else view?.scrollTo(0, doc.body?.scrollHeight ?? 0);
      } catch {
        /* ignore */
      }
      const elements = [...doc.querySelectorAll("div, main, section, ul, ol")];
      for (const el of elements) {
        if (el.scrollHeight <= el.clientHeight + 24) continue;
        const overflow = view ? view.getComputedStyle(el).overflowY : "";
        if (!/auto|scroll|overlay/i.test(overflow)) continue;
        el.scrollTop = el.scrollHeight;
        el.dispatchEvent(new Event("scroll", { bubbles: false }));
      }
    }
  };

  const clickNextPage = async () => {
    const next = findNextPageButton();
    if (!next) return false;

    const before = firstOrderKey();
    // A real navigation would unload the page and throw away everything read so
    // far, so keep the click in-page; a SPA handler still runs normally.
    if (next.tagName === "A") {
      next.ownerDocument.addEventListener("click", (event) => event.preventDefault(), {
        capture: true,
        once: true,
      });
    }
    next.click();

    const deadline = Date.now() + PAGE_WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(250);
      const after = firstOrderKey();
      if (after && after !== before) return true;
    }

    throw new Error("Timed out waiting for the next payments page.");
  };

  /* Amazon throttles bursts of order-page requests by leaving a connection open
   * with no response. Without a deadline the whole run sits on that one fetch
   * forever and never hands anything over. */
  const ORDER_FETCH_TIMEOUT_MS = 15000;

  const fetchOrderHtml = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ORDER_FETCH_TIMEOUT_MS);
    let res;
    let html;
    try {
      res = await fetch(url, {
        credentials: "include",
        redirect: "follow",
        signal: controller.signal,
      });
      html = await res.text();
    } catch (error) {
      throw new Error(
        error && error.name === "AbortError"
          ? `Timed out after ${ORDER_FETCH_TIMEOUT_MS}ms fetching the order page`
          : String(error),
      );
    } finally {
      clearTimeout(timer);
    }
    if (
      /\/ap\/signin/i.test(res.url || "") ||
      html.includes("Sign in or create account") ||
      html.includes("authportal-main-section") ||
      /<title[^>]*>\s*Amazon Sign-In/i.test(html)
    ) {
      throw new Error(
        `Sign-in page while fetching order details (${String(res.url || url).slice(0, 140)})`,
      );
    }
    return html;
  };

  const ORDER_DATE_RE = /(?:Order placed|Ordered on)\s+([A-Za-z]+ \d{1,2}, \d{4})/i;
  const DIGITAL_HINT_RE =
    /Ad[- ]free for Prime\s*Video|Kindle|Prime Video Channels|Prime membership|Audible/i;

  const pushTitle = (titles, raw) => {
    const title = stripTags(raw);
    if (!title || title.length < 4) return;
    if (/^amazon visa$/i.test(title) || /^tnf on prime$/i.test(title)) return;
    if (!titles.includes(title)) titles.push(title);
  };

  const parseOrderDetails = (html, orderId) => {
    const text = stripTags(html);
    const orderDate = text.match(ORDER_DATE_RE)?.[1] || null;
    const titles = [];
    for (const re of [
      /<a[^>]+href="[^"]*(?:ppx_hzod_title_dt_b_fed_asin_title|ppx_yo_dt_b_asin_title)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
      /<a[^>]+href="[^"]*(?:\/gp\/product\/|\/dp\/)[^"]*"[^>]*>([\s\S]{8,400}?)<\/a>/gi,
      /<img[^>]+alt="([^"]+)"[^>]*>/gi,
    ]) {
      let match;
      while ((match = re.exec(html))) pushTitle(titles, match[1]);
    }
    const digitalHint = text.match(DIGITAL_HINT_RE)?.[0] || null;
    return { order_id: orderId, order_date: orderDate, titles, digital_hint: digitalHint };
  };

  const TITLE_LINK_SELECTOR = 'a[href*="/gp/product/"], a[href*="/dp/"], a[href*="ppx_"]';

  const titlesFromDocument = (doc) => {
    const titles = [];
    for (const anchor of doc.querySelectorAll(TITLE_LINK_SELECTOR)) {
      pushTitle(titles, anchor.textContent || anchor.getAttribute("aria-label") || "");
    }
    for (const img of doc.querySelectorAll(`${TITLE_LINK_SELECTOR} img[alt], img[alt]`)) {
      const link = img.closest('a[href*="/gp/product/"], a[href*="/dp/"]');
      if (link) pushTitle(titles, img.getAttribute("alt") || "");
    }
    return titles;
  };

  /* /gp/css/order-details now 301s to /your-orders/order-details, a client-rendered
   * app. The fetched HTML can be a shell with no item titles in it, so when the
   * markup yields nothing, load the same URL in a hidden same-origin frame, let
   * it render, and read the live DOM instead. */
  const ORDER_RENDER_WAIT_MS = 5000;

  const parseOrderViaFrame = async (url, orderId) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText =
      "position:fixed;left:-10000px;top:0;width:1100px;height:900px;opacity:0;pointer-events:none";
    const loaded = new Promise((resolve) => {
      frame.addEventListener("load", () => resolve(true), { once: true });
      setTimeout(() => resolve(false), ORDER_RENDER_WAIT_MS);
    });
    frame.src = url;
    document.body.appendChild(frame);
    try {
      await loaded;
      const deadline = Date.now() + ORDER_RENDER_WAIT_MS;
      let titles = [];
      let text = "";
      while (Date.now() < deadline) {
        let doc = null;
        try {
          doc = frame.contentDocument;
        } catch {
          doc = null;
        }
        if (doc?.body) {
          titles = titlesFromDocument(doc);
          text = doc.body.innerText || "";
          if (titles.length > 0 || DIGITAL_HINT_RE.test(text)) break;
        }
        await sleep(300);
      }
      return {
        order_id: orderId,
        order_date: text.match(ORDER_DATE_RE)?.[1] || null,
        titles,
        digital_hint: text.match(DIGITAL_HINT_RE)?.[0] || null,
      };
    } finally {
      frame.remove();
    }
  };

  const buildNote = (order) => {
    const itemTitles = (order.titles ?? []).filter((title) => {
      const cleaned = stripTags(title);
      return !/^amazon visa$/i.test(cleaned) && !/^tnf on prime$/i.test(cleaned);
    });
    let summary;
    if (itemTitles.length) {
      summary = itemTitles
        .slice(0, 3)
        .map((title) => stripTags(title).replace(/&amp;/g, "&"))
        .join("; ");
      if (itemTitles.length > 3) summary += ` +${itemTitles.length - 3} more`;
    } else if (order.digital_hint) {
      summary = order.digital_hint;
    } else {
      return null;
    }
    if (order.order_date) {
      const parsed = new Date(order.order_date);
      const ordered = Number.isNaN(parsed.getTime())
        ? order.order_date
        : parsed.toLocaleString("en-US", { month: "short", day: "numeric" });
      return `Amazon: ${summary} (ordered ${ordered})`;
    }
    return `Amazon: ${summary}`;
  };

  const toBase64Url = (text) => {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };

  try {
    for (let attempt = 0; attempt < 75 && orderLinks().length === 0; attempt += 1) {
      // If the table is in an unreadable frame, waiting will not help.
      if (paymentFrame()) break;
      // Keep the badge informative while waiting: whatever the user screenshots
      // then says what the page actually contains.
      if (attempt % 5 === 0) say(`looking for the payments table… ${describePage()}`);
      await sleep(200);
    }

    let payments = [];
    let hasMore = false;
    let source = "dom";

    const fromState = parseStatePayments();
    if (fromState.payments.length > 0) {
      payments = fromState.payments;
      hasMore = fromState.hasMore;
      source = "next-data";
      say(`found ${payments.length} payments in the page data…`);

      if (hasMore && !reachedCutoff(payments)) {
        const extra = await collectFurtherPages(15);
        const known = new Set(payments.map((payment) => `${payment.order_id}:${payment.amount_cents}`));
        for (const payment of paymentsFromList(extra)) {
          const key = `${payment.order_id}:${payment.amount_cents}`;
          if (known.has(key)) continue;
          known.add(key);
          payments.push(payment);
          if (uniqueOrderCount(payments) >= MAX_UNIQUE_ORDERS) break;
        }
        say(`${payments.length} payments collected`);
      }

      /* The wallet app renders loaded rows into the DOM as well. Merge them:
       * a fetch whose body shape changed (or a scroll that loaded rows without a
       * recognizable JSON list) still shows up here. */
      const knownDom = new Set(
        payments.map((payment) => `${payment.order_id}:${payment.amount_cents}`),
      );
      const mergeDomRows = () => {
        const before = payments.length;
        for (const row of parsePaymentsFromDom()) {
          const key = `${row.order_id}:${row.amount_cents}`;
          if (knownDom.has(key)) continue;
          knownDom.add(key);
          payments.push(row);
          if (uniqueOrderCount(payments) >= MAX_UNIQUE_ORDERS) break;
        }
        return payments.length - before;
      };
      mergeDomRows();

      // Row count is the progress signal here, not captured responses.
      let idleRounds = 0;
      while (
        uniqueOrderCount(payments) < MAX_UNIQUE_ORDERS &&
        idleRounds < 2 &&
        !reachedCutoff(payments)
      ) {
        scrollForMore();
        await sleep(1500);
        if (mergeDomRows() === 0) idleRounds += 1;
        else idleRounds = 0;
        say(`${payments.length} payments collected`);
      }
    }

    const seen = new Set();
    let pageIndex = 0;
    let scrollRounds = 0;

    while (source === "dom") {
      const beforeParse = payments.length;
      for (const row of parsePaymentsFromDom()) {
        const key = `${row.order_id}:${row.amount_cents}`;
        if (seen.has(key)) continue;
        seen.add(key);
        payments.push(row);
        if (uniqueOrderCount(payments) >= MAX_UNIQUE_ORDERS) break;
      }
      if (payments.length > beforeParse) scrollRounds = 0;

      const orderCount = uniqueOrderCount(payments);
      say(`page ${pageIndex + 1} · ${payments.length} payments · ${orderCount} orders`);

      if (orderCount >= MAX_UNIQUE_ORDERS) break;
      // Oldest row is past the last unreviewed charge that needs a note.
      if (reachedCutoff(payments)) break;

      const next = findNextPageButton();
      if (!next) {
        // No control: the page may append the next batch on scroll instead.
        if (scrollRounds >= 2) break;
        scrollRounds += 1;
        scrollForMore();
        await sleep(1500);
        if (payments.length > beforeParse) pageIndex += 1;
        continue;
      }

      await sleep(DELAY_MS);
      try {
        const advanced = await clickNextPage();
        if (!advanced) break;
      } catch (error) {
        console.warn("[monai-amazon] pagination stopped:", error.message);
        break;
      }
      pageIndex += 1;
    }

    if (payments.length === 0) {
      const candidate = paymentFrame();

      if (candidate) {
        badge.style.background = "#0c4a6e";
        say(
          "the payments table is inside a frame — open it, then click this bookmark again.",
          candidate.src,
        );
        console.warn("[monai-amazon] payments table is in a frame:", candidate.src);
        return;
      }

      console.warn("[monai-amazon] nothing parsed:", describePage());
      handOff(collectDiagnostics("no-payments"));
      return;
    }

    const orders = [];
    const seenOrders = new Set();
    // One order fetch per unique order, up to the same 200-order ceiling the
    // pagination uses. Capping this lower silently dropped notes for every
    // payment past the cap even though their amounts had been collected.
    const toFetch = payments.filter((payment) => {
      // Payments older than the cutoff cannot belong to a charge that still
      // needs a note, so do not spend a request on their order page.
      if (stopDate) {
        const time = paymentTime(payment.payment_date);
        if (time !== null && time < stopDate.getTime()) return false;
      }
      if (seenOrders.has(payment.order_id)) return false;
      if (seenOrders.size >= MAX_UNIQUE_ORDERS) return false;
      seenOrders.add(payment.order_id);
      return true;
    });

    /* Notes only exist if an order page yields an item title. When none of them
     * do, the report needs to say what Amazon served instead of "nothing
     * matched" — otherwise a markup change is indistinguishable from a bad
     * date. */
    const orderDiagnostics = { fetched: 0, withNote: 0, failed: 0, samples: [], errors: [] };
    // If rendering in a frame does not surface titles either, do not pay the
    // wait for every remaining order — a run over 200 orders would take half an
    // hour. Three misses and the fallback is off, with the reason recorded.
    let frameMisses = 0;
    let failedRun = 0;

    for (const [index, payment] of toFetch.entries()) {
      say(`order ${index + 1}/${toFetch.length}…`);
      await sleep(DELAY_MS);
      try {
        const html = await fetchOrderHtml(payment.href);
        orderDiagnostics.fetched += 1;
        let order = parseOrderDetails(html, payment.order_id);

        if (order.titles.length === 0 && frameMisses < 3) {
          try {
            const rendered = await parseOrderViaFrame(payment.href, payment.order_id);
            if (rendered.titles.length > 0 || rendered.digital_hint) {
              order = {
                order_id: payment.order_id,
                order_date: order.order_date || rendered.order_date,
                titles: rendered.titles,
                digital_hint: order.digital_hint || rendered.digital_hint,
              };
              frameMisses = 0;
            } else {
              frameMisses += 1;
            }
          } catch {
            frameMisses += 1;
            /* keep whatever the fetched HTML gave us */
          }
        }

        const suggestedNote = buildNote(order);
        if (suggestedNote) orderDiagnostics.withNote += 1;
        else if (orderDiagnostics.samples.length < 3)
          orderDiagnostics.samples.push({
            order_id: payment.order_id,
            page_title: stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").slice(
              0,
              120,
            ),
            html_length: html.length,
            product_links: (html.match(/\/gp\/product\//g) || []).length,
            ppx_links: [...new Set(html.match(/ppx_[a-z0-9_]+/g) || [])].slice(0, 4),
          });
        orders.push({
          order_id: order.order_id,
          order_date: order.order_date,
          suggestedNote,
        });
      } catch (error) {
        orderDiagnostics.failed += 1;
        failedRun += 1;
        if (orderDiagnostics.errors.length < 3) {
          orderDiagnostics.errors.push(`${payment.order_id}: ${String(error)}`.slice(0, 200));
        }
        orders.push({ order_id: payment.order_id, error: String(error) });
        // Three failures in a row (throttled, signed out, timed out) will not fix
        // themselves by trying the remaining fifty. Ship what we have.
        if (failedRun >= 3) {
          console.warn("[monai-amazon] three order fetches failed in a row, stopping early");
          break;
        }
      }
      if (orderDiagnostics.failed === 0 || orders[orders.length - 1]?.error === undefined) {
        failedRun = 0;
      }
    }

    const payload = {
      kind: "scrape",
      scrapedAt: new Date().toISOString(),
      source,
      hasMore,
      payments: payments.map((payment) => ({
        order_id: payment.order_id,
        amount_cents: payment.amount_cents,
        payment_date: payment.payment_date,
      })),
      orders,
      orderDiagnostics,
    };

    say(`sending ${payments.length} payments to Monai…`);
    handOff(payload);
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    fail(message);
    // A failure that stays on amazon.com is invisible from Monai: no page load,
    // no log, no report. Send what the page looked like so the report can say
    // where the run stopped.
    try {
      const diagnostics = collectDiagnostics(`exception: ${message}`);
      diagnostics.bookmarkletOrigin = MONAI_ORIGIN;
      diagnostics.stopBefore = STOP_BEFORE;
      handOff(diagnostics);
    } catch {
      /* keep the badge on the Amazon page */
    }
  }
})();
