import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import worker, {
  SUPPORTED_LANGUAGES,
  LOCALE_STRINGS,
  computePayloadHash,
  formatLocalizedDubaiDate,
  resolveLanguage,
  translateCuratedPayload
} from "../src/worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = "https://dubai-guest-guide.stharanga89.workers.dev";

function createFreshPayload(nowIso = new Date().toISOString()) {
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
        detourAdvice: "Ask your driver to route via Sheikh Zayed Road.",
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
        whyWorthVisiting: "Ideal weather for beachfront lunches and evening terrace dining.",
        chips: ["High 25°C / Low 19°C", "Light Jacket Tonight"],
        publishedAt: new Date().toISOString()
      },
      {
        id: "ishq-raffles",
        category: "dining",
        timing: "Open Tonight • 19:00",
        area: "Za'abeel & Oud Metha",
        badgeTone: "emerald",
        title: "ISHQ by Chef Nimish Bhatia",
        whyWorthVisiting: "Intimate 22-seat Indian tasting menu at Raffles Dubai.",
        chips: ["22 Seats", "AED 799 Tasting"],
        endDate: "2027-12-31"
      },
      {
        id: "expired-item-must-not-translate",
        category: "culture",
        title: "Expired Old Festival",
        endDate: "2020-01-01",
        whyWorthVisiting: "This expired item must never reach translation."
      }
    ]
  };
}

function createMockEnv({ kvData = null, aiHandler = null, token = "test-secret-token" } = {}) {
  const store = new Map();
  if (kvData !== null) {
    store.set("advisories_json", typeof kvData === "string" ? kvData : JSON.stringify(kvData));
  }
  let aiCalls = 0;
  return {
    store,
    getAiCalls: () => aiCalls,
    env: {
      CONCIERGE_TOKEN: token,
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
              aiCalls += 1;
              return aiHandler(model, input, aiCalls);
            }
          }
        : undefined
    }
  };
}

test("resolveLanguage prioritizes valid ?lang=, parses Accept-Language quality, and rejects hostile values", () => {
  assert.equal(resolveLanguage("ar", "en-US,en;q=0.9"), "ar");
  assert.equal(resolveLanguage("AR-AE", null), "ar");
  assert.equal(resolveLanguage("zh_CN", null), "zh");
  assert.equal(resolveLanguage(null, "ru-RU,ru;q=0.9,en;q=0.8"), "ru");
  assert.equal(resolveLanguage(null, "de-DE;q=0.9, fr-FR;q=0.7, ar;q=0.8"), "ar");
  assert.equal(resolveLanguage("<script>alert(1)</script>", null), "en");
  assert.equal(resolveLanguage("xx", "de-DE,es;q=0.8"), "en");
  assert.equal(resolveLanguage(null, null), "en");
});

test("All 5 StayStandard languages provide complete localized static dictionaries and Asia/Dubai dates", () => {
  const sampleDate = new Date("2026-12-21T08:00:00+04:00");
  assert.deepEqual(Object.keys(SUPPORTED_LANGUAGES).sort(), ["ar", "en", "fr", "ru", "zh"]);
  assert.equal(SUPPORTED_LANGUAGES.ar.dir, "rtl");
  assert.equal(SUPPORTED_LANGUAGES.en.dir, "ltr");

  for (const code of Object.keys(SUPPORTED_LANGUAGES)) {
    const dict = LOCALE_STRINGS[code];
    assert.ok(dict, `Missing LOCALE_STRINGS for ${code}`);
    for (const cat of ["today", "dining", "culture", "tips"]) {
      assert.ok(dict.categories[cat] && dict.categories[cat].length > 0, `Missing category '${cat}' for ${code}`);
    }
    assert.ok(dict.evergreenFallback.title.length > 5);
    assert.ok(dict.evergreenFallback.subtitle.length > 10);
    assert.ok(dict.travelNoteLabel.length > 1);
    const formatted = formatLocalizedDubaiDate(sampleDate, code);
    assert.ok(formatted.includes("2026"), `Localized date for ${code} should contain 2026: ${formatted}`);
  }
});

test("GET /data/advisories.json?lang=ar translates via Workers AI, strips XSS/expired items, caches in KV, and serves ETag 304", async () => {
  const seenInputs = [];
  const mock = createMockEnv({
    kvData: createFreshPayload(),
    aiHandler: (_model, input) => {
      const prompt = input.messages[0].content;
      seenInputs.push(prompt);
      assert.ok(!prompt.includes("expired-item-must-not-translate"), "Expired items must be filtered BEFORE translation");
      return {
        response: JSON.stringify({
          urgentBanner: {
            headline: "تحويلة مرورية على شارع الوصل",
            summary: "يرجى إضافة 15 دقيقة إضافية بين جميرا ووسط المدينة.",
            detourAdvice: "اطلب من السائق استخدام شارع الشيخ زايد."
          },
          advisories: [
            {
              id: "dubai-weather",
              timing: "اليوم • 25°/19°م",
              area: "دبي",
              title: "سماء صافية ونسيم لطيف عند الغروب <script>bad()</script>",
              whyWorthVisiting: "طقس مثالي لتناول الغداء على الشاطئ والعشاء في التراس.",
              chips: ["العظمى 25°م / الصغرى 19°م", "سترة خفيفة مساءً"]
            },
            {
              id: "ishq-raffles",
              timing: "مفتوح الليلة • 19:00",
              area: "زعبيل وعود ميثاء",
              title: "ISHQ للشيف نيميش بهاتيا",
              whyWorthVisiting: "قائمة تذوق هندية فاخرة في رافلز دبي لـ 22 ضيفاً فقط.",
              chips: ["22 مقعداً", "799 درهم"]
            }
          ]
        })
      };
    }
  });

  // 1st request: AI translation + KV write
  const res1 = await worker.fetch(new Request(`${BASE}/data/advisories.json?lang=ar`), mock.env);
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get("content-language"), "ar");
  assert.equal(res1.headers.get("x-content-language"), "ar");
  assert.equal(res1.headers.get("x-translation-cache"), "ai-translated");
  const etag1 = res1.headers.get("etag");
  assert.ok(etag1 && etag1.startsWith('W/"ar-ar-'), `Expected weak ETag for ar, got ${etag1}`);
  const body1 = await res1.json();
  assert.equal(body1.meta.lang, "ar");
  assert.equal(body1.meta.dir, "rtl");
  assert.equal(body1.meta.translationFallback, false);
  assert.equal(body1.meta.urgentBanner.label, "حول المدينة");
  assert.equal(body1.meta.urgentBanner.headline, "تحويلة مرورية على شارع الوصل");
  assert.equal(body1.advisories.length, 2);
  assert.ok(!body1.advisories[0].title.includes("<script>"), "Angle brackets must be stripped from AI output");
  assert.equal(body1.advisories[0].categoryLabel, "اليوم وهذا المساء");
  assert.equal(mock.getAiCalls(), 1);

  // 2nd request: KV cache hit (0 extra AI calls)
  const res2 = await worker.fetch(new Request(`${BASE}/data/advisories.json?lang=ar`), mock.env);
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get("x-translation-cache"), "kv-hit");
  assert.equal(res2.headers.get("etag"), etag1);
  assert.equal(mock.getAiCalls(), 1);

  // 3rd request: conditional If-None-Match -> 304 Not Modified
  const res3 = await worker.fetch(
    new Request(`${BASE}/data/advisories.json?lang=ar`, {
      headers: { "if-none-match": etag1 }
    }),
    mock.env
  );
  assert.equal(res3.status, 304);
  assert.equal(await res3.text(), "");
  assert.equal(res3.headers.get("etag"), etag1);
  assert.equal(mock.getAiCalls(), 1);
});

test("Graceful fallback returns HTTP 200 with localized chrome and English copy when Workers AI fails or is unbound", async () => {
  const failing = createMockEnv({
    kvData: createFreshPayload(),
    aiHandler: () => {
      throw new Error("Workers AI daily neuron quota exceeded");
    }
  });

  const res = await worker.fetch(new Request(`${BASE}/data/advisories.json?lang=fr`), failing.env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-language"), "fr");
  assert.equal(res.headers.get("x-content-language"), "en");
  assert.equal(res.headers.get("x-translation-cache"), "fallback-error");
  const data = await res.json();
  assert.equal(data.meta.lang, "fr");
  assert.equal(data.meta.contentLang, "en");
  assert.equal(data.meta.translationFallback, true);
  assert.equal(data.advisories[0].categoryLabel, "Aujourd'hui et ce soir");
  assert.equal(data.advisories[0].title, "Clear Skies & Mild Sunset Breeze");
});

test("POST /api/prewarm enforces bearer auth and warms KV caches for subsequent guest reads", async () => {
  const mock = createMockEnv({
    kvData: createFreshPayload(),
    aiHandler: () => ({
      response: JSON.stringify({
        urgentBanner: {
          headline: "Объезд на улице Аль-Васл",
          summary: "Заложите 15 дополнительных минут на поездку.",
          detourAdvice: "Рекомендуется маршрут по Sheikh Zayed Road."
        },
        advisories: [
          {
            id: "dubai-weather",
            timing: "Сегодня • 25°/19°C",
            area: "Дубай",
            title: "Ясное небо и мягкий бриз на закате",
            whyWorthVisiting: "Идеальная погода для пляжного отдыха и ужина на террасе.",
            chips: ["Макс. 25°C / Мин. 19°C", "Лёгкий жакет вечером"]
          },
          {
            id: "ishq-raffles",
            timing: "Открыто вечером • 19:00",
            area: "Забиль и Уд-Мета",
            title: "ISHQ от шефа Нимиша Бхатии",
            whyWorthVisiting: "Камерный сет-ужин на 22 места в Raffles Dubai.",
            chips: ["22 места", "AED 799"]
          }
        ]
      })
    })
  });

  // Unauthenticated -> 401
  const unauth = await worker.fetch(new Request(`${BASE}/api/prewarm`, { method: "POST" }), mock.env);
  assert.equal(unauth.status, 401);

  // Authenticated pre-warm for ru
  const warm = await worker.fetch(
    new Request(`${BASE}/api/prewarm`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-secret-token",
        "content-type": "application/json"
      },
      body: JSON.stringify({ languages: ["ru"] })
    }),
    mock.env
  );
  assert.equal(warm.status, 200);
  const warmData = await warm.json();
  assert.equal(warmData.ok, true);
  assert.equal(warmData.results.ru.cacheStatus, "ai-translated");
  assert.equal(mock.getAiCalls(), 1);

  // Live guest read for ?lang=ru now hits KV directly
  const guestRu = await worker.fetch(new Request(`${BASE}/data/advisories.json?lang=ru`), mock.env);
  assert.equal(guestRu.status, 200);
  assert.equal(guestRu.headers.get("x-translation-cache"), "kv-hit");
  assert.equal(mock.getAiCalls(), 1);
});

test("POST /api/advisories persists syncHealth for /readyz without leaking operational telemetry to guests", async () => {
  const mock = createMockEnv();
  const payload = createFreshPayload();
  payload.meta.syncMeta = {
    sourcesOk: 5,
    sourcesTotal: 6,
    degradedSources: ["Dubai Media Office"],
    durationMs: 4210,
    triggerSource: "workflow_dispatch"
  };

  const postRes = await worker.fetch(
    new Request(`${BASE}/api/advisories`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-secret-token",
        "content-type": "application/json"
      },
      body: JSON.stringify(payload)
    }),
    mock.env
  );
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.ok, true);
  assert.ok(postJson.contentHash && postJson.contentHash.length === 16);

  // /readyz exposes syncHealth
  const readyRes = await worker.fetch(new Request(`${BASE}/readyz`), mock.env);
  assert.equal(readyRes.status, 200);
  const ready = await readyRes.json();
  assert.equal(ready.syncHealth.sourcesOk, 5);
  assert.equal(ready.syncHealth.sourcesTotal, 6);
  assert.deepEqual(ready.syncHealth.degradedSources, ["Dubai Media Office"]);
  assert.equal(ready.syncHealth.triggerSource, "workflow_dispatched");

  // Guest /data/advisories.json does NOT leak syncMeta
  const guestRes = await worker.fetch(new Request(`${BASE}/data/advisories.json`), mock.env);
  const guestJson = await guestRes.json();
  assert.equal(guestJson.meta.syncMeta, undefined);
  assert.equal(guestJson.meta.degradedSources, undefined);
});

test("Guest index.html inline script parses cleanly and includes 5-language switcher, RTL support, and ETag auto-refresh", () => {
  const htmlPath = path.join(__dirname, "..", "public", "index.html");
  const html = fs.readFileSync(htmlPath, "utf8");

  const scriptMatches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptMatches.length >= 1, "index.html must include inline script");
  for (const m of scriptMatches) {
    new vm.Script(m[1]);
  }

  for (const lang of ["en", "ar", "ru", "fr", "zh"]) {
    assert.ok(html.includes(`data-lang="${lang}"`), `Missing language switcher button for '${lang}'`);
  }
  assert.ok(html.includes('html[dir="rtl"]'), "Missing Arabic RTL CSS rules");
  assert.ok(html.includes("IBM Plex Sans Arabic"), "Missing Arabic typography font");
  assert.ok(html.includes("If-None-Match"), "Missing conditional ETag silent auto-refresh");
  assert.ok(html.includes("visibilitychange"), "Missing tab-focus live refresh hook");
  assert.ok(!html.includes("innerHTML"), "index.html must never use innerHTML");
  for (const key of ["shortlistBtn:", "saveToShortlist:", "askAboutThis:", "sendShortlistWa:", "allAreas:", "askConciergeBtn:", "searchPlaceholder:", "mapToggle:", "aiTitle:", "discoverCta:"]) {
    const matches = html.split(key).length - 1;
    assert.equal(matches, 5, `Expected '${key}' localized across all 5 languages, found ${matches}`);
  }
});

test("computePayloadHash changes deterministically when advisory content changes", async () => {
  const base = createFreshPayload();
  const h1 = await computePayloadHash(base);
  const h2 = await computePayloadHash(base);
  assert.equal(h1, h2);
  base.advisories[0].title = "Updated Evening Breeze";
  const h3 = await computePayloadHash(base);
  assert.notEqual(h1, h3);
});

test("Workers AI translation accepts both pre-parsed object responses and OpenAI choices responses with model fallback", async () => {
  const seenModels = [];
  const mock = createMockEnv({
    kvData: createFreshPayload(),
    aiHandler: (model) => {
      seenModels.push(model);
      if (seenModels.length === 1) {
        throw new Error("Primary model transient 503");
      }
      return {
        choices: [
          {
            message: {
              content: JSON.stringify({
                urgentBanner: {
                  headline: "Déviation sur Al Wasl Road",
                  summary: "Prévoyez 15 minutes supplémentaires entre Jumeirah et Downtown.",
                  detourAdvice: "Demandez à votre chauffeur d'emprunter Sheikh Zayed Road."
                },
                advisories: [
                  {
                    id: "dubai-weather",
                    timing: "Aujourd'hui • 25°/19°C",
                    area: "Dubaï",
                    title: "Ciel dégagé et brise douce au coucher du soleil",
                    whyWorthVisiting: "Conditions idéales pour un déjeuner en bord de mer et un dîner en terrasse.",
                    chips: ["Max 25°C / Min 19°C", "Veste légère ce soir"]
                  },
                  {
                    id: "ishq-raffles",
                    timing: "Ouvert ce soir • 19:00",
                    area: "Za'abeel & Oud Metha",
                    title: "ISHQ par le Chef Nimish Bhatia",
                    whyWorthVisiting: "Menu dégustation indien intimiste de 22 couverts au Raffles Dubai.",
                    chips: ["22 couverts", "Menu 799 AED"]
                  }
                ]
              })
            }
          }
        ]
      };
    }
  });

  const res = await worker.fetch(new Request(`${BASE}/data/advisories.json?lang=fr`), mock.env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-translation-cache"), "ai-translated");
  assert.equal(seenModels.length, 2);
  assert.equal(seenModels[0], "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  assert.equal(seenModels[1], "@cf/google/gemma-4-26b-a4b-it");
  const data = await res.json();
  assert.equal(data.meta.contentLang, "fr");
  assert.equal(data.advisories[0].title, "Ciel dégagé et brise douce au coucher du soleil");
});

test("/readyz exposes freshness, translation cache hit/AI-failure rates, and latency headers without leaking to guests", async () => {
  const fresh = createFreshPayload(new Date().toISOString());
  const mock = createMockEnv({
    kvData: fresh,
    aiHandler: () => {
      throw new Error("Simulated AI outage");
    }
  });

  // Trigger a fallback-error event via /data/advisories.json?lang=ar
  const arRes = await worker.fetch(
    new Request(`${BASE}/data/advisories.json?lang=ar`, { headers: { "X-Request-ID": "obs-req-1" } }),
    mock.env
  );
  assert.equal(arRes.status, 200);
  assert.equal(arRes.headers.get("x-request-id"), "obs-req-1");
  assert.ok(arRes.headers.get("x-response-time-ms") !== null);
  assert.equal(arRes.headers.get("x-translation-cache"), "fallback-error");
  const arData = await arRes.json();
  assert.equal(arData.meta.metrics, undefined);

  // Trigger a persisted kv-hit via /api/prewarm using a seeded cache? Just wait for async persist
  await new Promise((r) => setTimeout(r, 15));

  const readyRes = await worker.fetch(new Request(`${BASE}/readyz`), mock.env);
  assert.equal(readyRes.status, 200);
  assert.ok(readyRes.headers.get("x-response-time-ms") !== null);
  const ready = await readyRes.json();
  assert.ok(ready.freshness);
  assert.equal(typeof ready.freshness.stale, "boolean");
  assert.equal(ready.metrics.translation.persisted.fallbackError, 1);
  assert.equal(ready.metrics.translation.aiFailureRate, 1);
  assert.equal(ready.metrics.translation.cacheHitRate, 0);
  assert.match(ready.metrics.translation.persisted.lastError, /Simulated AI outage/);
  assert.equal(ready.metrics.runtime.errors5xx, 0);
});

