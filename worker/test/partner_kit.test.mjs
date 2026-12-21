import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import worker from "../src/worker.js";

const BASE = "https://dubai-guest-guide.stharanga89.workers.dev";

function createMockEnv({ kvValue = '{"advisories":[]}', kvThrows = false } = {}) {
  return {
    GUEST_UPDATES: {
      async get() {
        if (kvThrows) throw new Error("KV unreachable");
        return kvValue;
      }
    },
    ASSETS: {
      async fetch() {
        return new Response("<html><body>Guide</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" }
        });
      }
    }
  };
}

/**
 * Minimal Shadow-DOM sandbox to execute /embed.js with untrusted attribute inputs
 * and assert zero HTML injection, strict hex validation, and safe link construction.
 */
function runEmbedInFakeDom(scriptSource, attrs) {
  const appendedHosts = [];

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.id = "";
      this.className = "";
      this.href = "";
      this.target = "";
      this.rel = "";
      this.style = { cssText: "" };
      this.attributes = new Map();
      this.children = [];
      this._textContent = "";
      this.shadowRoot = null;
    }
    set innerHTML(_v) {
      throw new Error("XSS VIOLATION: innerHTML must never be assigned by /embed.js");
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v);
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    attachShadow(opts) {
      assert.equal(opts.mode, "open");
      this.shadowRoot = new FakeElement("#shadow-root");
      return this.shadowRoot;
    }
  }

  const fakeScript = new FakeElement("script");
  for (const [k, v] of Object.entries(attrs)) {
    fakeScript.setAttribute(k, v);
  }

  const fakeDocument = {
    currentScript: fakeScript,
    body: {
      appendChild(node) {
        appendedHosts.push(node);
        return node;
      }
    },
    getElementById(id) {
      return appendedHosts.find((el) => el.id === id) || null;
    },
    querySelector() {
      return fakeScript;
    },
    createElement(tag) {
      return new FakeElement(tag);
    },
    addEventListener() {}
  };

  vm.runInNewContext(scriptSource, {
    document: fakeDocument,
    encodeURIComponent,
    parseInt
  });

  assert.equal(appendedHosts.length, 1, "Launcher host should mount exactly once");
  const host = appendedHosts[0];
  assert.ok(host.shadowRoot, "Launcher must isolate styles inside a Shadow Root");
  const styleEl = host.shadowRoot.children.find((c) => c.tagName === "STYLE");
  const linkEl = host.shadowRoot.children.find((c) => c.tagName === "A");
  assert.ok(styleEl, "Shadow DOM must contain isolated <style>");
  assert.ok(linkEl, "Shadow DOM must contain <a> launcher link");
  return { host, styleEl, linkEl };
}

test("GET /embed.js returns 200 OK, JS MIME type, caching headers, <3 KB, and valid JS", async () => {
  const res = await worker.fetch(new Request(`${BASE}/embed.js`), createMockEnv());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/javascript; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "public, max-age=3600");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");

  const body = await res.text();
  const byteSize = Buffer.byteLength(body, "utf8");
  assert.ok(byteSize < 3072, `Expected /embed.js < 3072 bytes, got ${byteSize} bytes`);

  // Verify syntactically valid JavaScript
  new vm.Script(body);

  // Verify no dangerous DOM sinks exist in embed script
  for (const forbidden of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "javascript:"]) {
    assert.ok(!body.includes(forbidden), `Forbidden sink '${forbidden}' found in /embed.js`);
  }
  assert.ok(body.includes("attachShadow"), "/embed.js must use Shadow DOM");
  assert.ok(body.includes("textContent"), "/embed.js must assign text via textContent");
  assert.ok(body.includes("noopener noreferrer"), "/embed.js must set rel='noopener noreferrer'");
});

test("GET /embed.js runtime honors valid attributes and neutralizes XSS payloads", async () => {
  const res = await worker.fetch(new Request(`${BASE}/embed.js`), createMockEnv());
  const js = await res.text();

  // 1. Valid hotel customization
  const clean = runEmbedInFakeDom(js, {
    "data-hotel": "Raffles Dubai",
    "data-label": "Raffles Live Guide",
    "data-accent": "#1B6452",
    "data-position": "left"
  });
  assert.equal(clean.linkEl.href, `${BASE}/?hotel=raffles-dubai`);
  assert.equal(clean.linkEl.target, "_blank");
  assert.equal(clean.linkEl.rel, "noopener noreferrer");
  assert.match(clean.host.style.cssText, /left:20px/);
  assert.match(clean.styleEl.textContent, /background:#1B6452/);
  const labelSpan = clean.linkEl.children[1];
  assert.equal(labelSpan.textContent, "Raffles Live Guide");

  // 2. Hostile XSS attributes: CSS injection in accent, HTML tag in label, script breakout in hotel & position
  const hostile = runEmbedInFakeDom(js, {
    "data-hotel": '"><script>alert(1)</script>',
    "data-label": "<img src=x onerror=alert(1)>",
    "data-accent": "red;background:url(javascript:alert(1))",
    "data-position": "left;top:0;background:red"
  });
  assert.equal(hostile.linkEl.href, `${BASE}/?hotel=script-alert-1-script`);
  assert.match(hostile.host.style.cssText, /right:20px/);
  assert.ok(!hostile.styleEl.textContent.includes("javascript:"), "CSS injection leaked into Shadow style");
  assert.match(hostile.styleEl.textContent, /background:#A9864B/, "Invalid hex must fall back to #A9864B");
  assert.equal(hostile.linkEl.children[1].textContent, "<img src=x onerror=alert(1)>");

  // 3. Multi-language data-lang support (Arabic RTL default label + safe query encoding + hostile lang rejection)
  const arDefault = runEmbedInFakeDom(js, {
    "data-hotel": "Raffles Dubai",
    "data-lang": "ar"
  });
  assert.equal(arDefault.linkEl.href, `${BASE}/?hotel=raffles-dubai&lang=ar`);
  assert.equal(arDefault.linkEl.dir, "rtl");
  assert.equal(arDefault.linkEl.children[1].textContent, "دليل الكونسيرج المباشر");

  const hostileLang = runEmbedInFakeDom(js, {
    "data-lang": "xx<script>alert(1)</script>"
  });
  assert.equal(hostileLang.linkEl.href, `${BASE}/`);
  assert.equal(hostileLang.linkEl.children[1].textContent, "Live Concierge Guide");
});

test("POST /embed.js and POST /partner-kit return 405 Method Not Allowed", async () => {
  for (const path of ["/embed.js", "/partner-kit"]) {
    const res = await worker.fetch(new Request(`${BASE}${path}`, { method: "POST" }), createMockEnv());
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "GET, HEAD");
  }
});

test("GET /partner-kit returns 200 OK, HTML MIME type, required blocks, and zero backend jargon", async () => {
  const res = await worker.fetch(new Request(`${BASE}/partner-kit`), createMockEnv());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");

  const html = await res.text();
  // Verify every inline <script> block in /partner-kit parses cleanly as valid JS
  const scriptMatches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptMatches.length >= 1, "/partner-kit must include inline interactive script");
  for (const match of scriptMatches) {
    new vm.Script(match[1]);
  }
  assert.ok(html.includes("Your Live Dubai Concierge Guide"), "Missing Pre-Arrival Email Card title");
  assert.ok(html.includes(`${BASE}/embed.js`), "Missing /embed.js website button snippet reference");
  assert.ok(html.includes("Copy Email Block"), "Missing 1-click Copy Email Block button");
  assert.ok(html.includes("Copy Floating Button"), "Missing 1-click Copy Floating Button button");
  assert.ok(html.includes("Copy Plain Button"), "Missing 1-click Copy Plain Button button");
  assert.ok(html.includes('id="guestLang"'), "Missing Default Guest Language selector in /partner-kit");
  assert.ok(html.includes('role="presentation"'), "Email block must use table-based Gmail/Outlook layout");
  assert.ok(!html.includes("innerHTML"), "/partner-kit script must not use innerHTML");

  // Strip <style>, <script>, and HTML tags to audit visible hospitality copy for backend jargon
  const visibleText = html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .toLowerCase();

  const bannedJargon = [
    "cloudflare",
    "worker",
    "wrangler",
    "shadow dom",
    "json",
    "cron",
    "endpoint",
    "backend",
    "middleware",
    "payload",
    "regex",
    "github",
    "webhook",
    "serverless",
    "mime",
    "xss"
  ];
  for (const term of bannedJargon) {
    assert.ok(
      !new RegExp(`\\b${term}\\b`, "i").test(visibleText),
      `Technical jargon '${term}' found in visible /partner-kit hospitality copy`
    );
  }
  assert.ok(!/\bkv\b/i.test(visibleText), "Technical jargon 'KV' found in visible /partner-kit copy");
  assert.ok(!/\bapi\b/i.test(visibleText), "Technical jargon 'API' found in visible /partner-kit copy");
  assert.ok(!/\bcdn\b/i.test(visibleText), "Technical jargon 'CDN' found in visible /partner-kit copy");
});

test("Existing /healthz and /readyz probe contracts remain intact", async () => {
  const h = await worker.fetch(new Request(`${BASE}/healthz`), createMockEnv());
  assert.equal(h.status, 200);
  assert.equal((await h.json()).service, "dubai-guest-guide");

  const rOk = await worker.fetch(new Request(`${BASE}/readyz`), createMockEnv());
  assert.equal(rOk.status, 200);
  assert.equal((await rOk.json()).kv, "reachable");

  const rFail = await worker.fetch(new Request(`${BASE}/readyz`), createMockEnv({ kvThrows: true }));
  assert.equal(rFail.status, 503);
});
