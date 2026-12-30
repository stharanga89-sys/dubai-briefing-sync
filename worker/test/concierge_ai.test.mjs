import test from "node:test";
import assert from "node:assert/strict";
import worker, {
  askConcierge,
  buildGroundedFallbackAnswer,
  sanitizeGuestQuestion
} from "../src/worker.js";

const BASE = "https://dubai-guest-guide.stharanga89.workers.dev";

function createSamplePayload() {
  const nowIso = new Date().toISOString();
  return {
    meta: {
      updatedAt: nowIso,
      conciergePhone: "+97143149511",
      conciergePhoneDisplay: "+971 4 314 9511",
      whatsappNumber: "97143149511",
      urgentBanner: {
        active: true,
        label: "Around Town",
        headline: "Al Wasl Road Corridor Diversion",
        summary: "Allow 15 extra minutes between Jumeirah and Downtown.",
        detourAdvice: "Route via Sheikh Zayed Road (E11).",
        endDate: "2027-12-31"
      }
    },
    advisories: [
      {
        id: "dubai-weather",
        category: "today",
        timing: "Today • 25°/19°C",
        area: "Dubai",
        badgeTone: "emerald",
        title: "Clear Skies & Mild Sunset Breeze",
        whyWorthVisiting: "Ideal weather for J1 Beach lunches and evening terrace dining.",
        chips: ["High 25°C / Low 19°C", "Light Jacket Tonight"],
        publishedAt: nowIso
      },
      {
        id: "ishq-raffles",
        category: "dining",
        timing: "Open Tonight • 19:00",
        area: "Za'abeel & Oud Metha",
        badgeTone: "emerald",
        title: "ISHQ by Chef Nimish Bhatia",
        whyWorthVisiting: "Intimate 22-seat Michelin-calibre Indian tasting menu at Raffles Dubai.",
        chips: ["22 Seats", "AED 799 Tasting"],
        endDate: "2027-12-31"
      },
      {
        id: "dress-code-difc",
        category: "tips",
        timing: "Evening Standard",
        area: "DIFC",
        badgeTone: "neutral",
        title: "Evening Dress Code: Smart Elegant",
        whyWorthVisiting: "Fine dining venues across DIFC and Downtown welcome smart elegant attire from 18:00.",
        chips: ["No Shorts After 18:00", "Closed Shoes"],
        endDate: "2027-12-31"
      }
    ]
  };
}

function createMockEnv({ kvData = createSamplePayload(), aiHandler = null } = {}) {
  const store = new Map();
  if (kvData !== null) {
    store.set("advisories_json", typeof kvData === "string" ? kvData : JSON.stringify(kvData));
  }
  return {
    GUEST_UPDATES: {
      async get(key) {
        return store.has(key) ? store.get(key) : null;
      },
      async put(key, val) {
        store.set(key, val);
      }
    },
    AI: aiHandler
      ? {
          async run(model, input) {
            return aiHandler(model, input);
          }
        }
      : undefined
  };
}

test("sanitizeGuestQuestion strips control chars, angle brackets, and enforces max length", () => {
  const cleaned = sanitizeGuestQuestion("  <b>Best dinner</b>\n\t tonight?  ");
  assert.equal(cleaned, "bBest dinner/b tonight?");
  assert.ok(!cleaned.includes("<") && !cleaned.includes(">"));
  assert.equal(sanitizeGuestQuestion("a".repeat(500)).length, 280);
});

test("POST /api/concierge validates HTTP method, body size, JSON syntax, and empty question", async () => {
  const env = createMockEnv();

  const getRes = await worker.fetch(new Request(`${BASE}/api/concierge`, { method: "GET" }), env);
  assert.equal(getRes.status, 405);

  const badJson = await worker.fetch(
    new Request(`${BASE}/api/concierge`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.1" },
      body: "{bad-json"
    }),
    env
  );
  assert.equal(badJson.status, 400);

  const emptyQ = await worker.fetch(
    new Request(`${BASE}/api/concierge`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.2" },
      body: JSON.stringify({ question: "   " })
    }),
    env
  );
  assert.equal(emptyQ.status, 400);

  const huge = await worker.fetch(
    new Request(`${BASE}/api/concierge`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.3" },
      body: JSON.stringify({ question: "x".repeat(9000) })
    }),
    env
  );
  assert.equal(huge.status, 413);
});

test("POST /api/concierge returns grounded Workers AI reply, strips angle brackets, and maps valid recommendation IDs", async () => {
  const env = createMockEnv({
    aiHandler: () => ({
      response: JSON.stringify({
        answer: "For tonight's dinner, we recommend ISHQ at Raffles Dubai <script>alert(1)</script> — an intimate 22-seat tasting menu.",
        recommendedIds: ["ishq-raffles", "non-existent-id"]
      })
    })
  });

  const res = await worker.fetch(
    new Request(`${BASE}/api/concierge`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.10" },
      body: JSON.stringify({
        question: "Best Michelin dinner tonight?",
        lang: "en",
        hotel: "Raffles Dubai"
      })
    }),
    env
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.source, "ai");
  assert.equal(data.lang, "en");
  assert.equal(data.dir, "ltr");
  assert.ok(!data.answer.includes("<script>"), "Angle brackets must be stripped from AI output");
  assert.equal(data.recommendations.length, 1);
  assert.equal(data.recommendations[0].id, "ishq-raffles");
  assert.match(data.whatsappUrl, /^https:\/\/wa\.me\/97143149511\?text=/);
});

test("POST /api/concierge gracefully falls back to multilingual guide-match when Workers AI throws or is unbound", async () => {
  const failingEnv = createMockEnv({
    aiHandler: () => {
      throw new Error("Simulated AI outage");
    }
  });

  const res = await worker.fetch(
    new Request(`${BASE}/api/concierge`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.20" },
      body: JSON.stringify({
        question: "ما هي قواعد اللباس في DIFC؟",
        lang: "ar"
      })
    }),
    failingEnv
  );

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.source, "guide-match");
  assert.equal(data.lang, "ar");
  assert.equal(data.dir, "rtl");
  assert.ok(data.recommendations.length >= 1);
  assert.equal(data.recommendations[0].id, "dress-code-difc");
  assert.match(data.whatsappUrl, /^https:\/\/wa\.me\/97143149511\?text=/);

  const directFallback = buildGroundedFallbackAnswer("traffic and DXB airport", "en", createSamplePayload());
  assert.match(directFallback.answer, /Al Wasl Road Corridor Diversion/);

  const unboundRes = await askConcierge({}, { question: "dinner", lang: "fr", curatedPayload: createSamplePayload() });
  assert.equal(unboundRes.source, "guide-match");
  assert.equal(unboundRes.lang, "fr");
});

test("POST /api/concierge enforces per-IP rate limit (429 after 18 requests/min)", async () => {
  const env = createMockEnv();
  const ip = "203.0.113.77";

  for (let i = 0; i < 18; i++) {
    const res = await worker.fetch(
      new Request(`${BASE}/api/concierge`, {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": ip },
        body: JSON.stringify({ question: `Quick question ${i}`, lang: "en" })
      }),
      env
    );
    assert.equal(res.status, 200, `Request ${i + 1} should succeed`);
  }

  const limited = await worker.fetch(
    new Request(`${BASE}/api/concierge`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify({ question: "One too many", lang: "en" })
    }),
    env
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "30");
});
