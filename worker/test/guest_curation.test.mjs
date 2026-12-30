import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker, { curateGuestPayload, validateAndNormalizePayload } from "../src/worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = "https://dubai-guest-guide.stharanga89.workers.dev";

function createMockEnv({ kvValue = null, token = "test-secret-token" } = {}) {
  const store = new Map();
  if (kvValue !== null) store.set("advisories_json", kvValue);
  return {
    CONCIERGE_TOKEN: token,
    GUEST_UPDATES: {
      async get(key) {
        return store.has(key) ? store.get(key) : null;
      },
      async put(key, val) {
        store.set(key, val);
      }
    },
    ASSETS: {
      async fetch() {
        return new Response(
          JSON.stringify({
            meta: {
              conciergePhone: "+97143149511",
              conciergePhoneDisplay: "+971 4 314 9511",
              whatsappNumber: "97143149511"
            },
            advisories: [
              {
                id: "stale-static-trap",
                title: "Stale Historical Item That Must Never Leak",
                description: "Should never be returned as fallback."
              }
            ]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
    }
  };
}

test("Strict Asia/Dubai freshness gate rejects yesterday endDate/eventDate across UTC midnight boundary", () => {
  // 2026-12-15T20:30:00Z == 2026-12-16 00:30 Asia/Dubai (already Dec 16 in Dubai!)
  const dubaiDec16Early = new Date("2026-12-15T20:30:00Z");

  const { payload, stats } = curateGuestPayload(
    {
      meta: { updatedAt: "2026-12-15T20:00:00Z" },
      advisories: [
        {
          id: "yesterday-end",
          category: "dining",
          title: "Expired Tasting Pop-Up",
          endDate: "2026-12-15",
          description: "Ended yesterday in Dubai time."
        },
        {
          id: "yesterday-event",
          category: "culture",
          title: "Yesterday Opera Recital",
          eventDate: "2026-12-15",
          description: "Held on Dec 15 in Dubai."
        },
        {
          id: "today-active",
          category: "culture",
          title: "Denis Matsuev Gala at Dubai Opera",
          eventDate: "2026-12-16",
          area: "Downtown Dubai",
          timing: "Tonight 20:00",
          description: "Virtuoso piano gala in the Main Auditorium at Dubai Opera."
        }
      ]
    },
    { now: dubaiDec16Early }
  );

  assert.equal(payload.meta.dubaiDateIso, "2026-12-16");
  assert.equal(payload.advisories.length, 1);
  assert.equal(payload.advisories[0].id, "today-active");
  assert.equal(stats.rejectedCount, 2);
});

test("Strict freshness gate strips transient advisories older than 72 hours while preserving fresh & evergreen items", () => {
  const now = new Date("2026-12-15T12:00:00+04:00");
  const { payload } = curateGuestPayload(
    {
      meta: { updatedAt: "2026-12-15T07:00:00+04:00" },
      advisories: [
        {
          id: "stale-73h",
          category: "today",
          title: "Old Weather Squall",
          publishedAt: "2026-12-12T10:00:00+04:00",
          description: "74 hours old transient alert."
        },
        {
          id: "fresh-12h",
          category: "today",
          title: "Clear 25°C Skies & Sunset Breeze",
          publishedAt: "2026-12-15T00:00:00+04:00",
          description: "Ideal afternoon for J1 Beach and sunset terrace dining."
        },
        {
          id: "evergreen-dress-code",
          category: "compliance",
          title: "Evening Dress Code: Smart Elegant",
          publishedAt: "2026-11-01T07:00:00+04:00",
          description: "Fine dining and DIFC lounges welcome smart elegant attire from 18:00."
        }
      ]
    },
    { now }
  );

  const ids = payload.advisories.map((a) => a.id);
  assert.ok(!ids.includes("stale-73h"), "Transient advisory >72h must be rejected");
  assert.ok(ids.includes("fresh-12h"), "Fresh transient item must be kept");
  assert.ok(ids.includes("evergreen-dress-code"), "Evergreen etiquette tip must be kept");
  const dressTip = payload.advisories.find((a) => a.id === "evergreen-dress-code");
  assert.equal(dressTip.category, "tips");
  assert.equal(dressTip.categoryLabel, "Practical Tips");
});

test("NYE items remain active through 2026-12-31 23:59 GST and are strictly removed on 2027-01-01 00:00 GST", () => {
  const nyePayload = {
    meta: { updatedAt: "2026-12-31T12:00:00+04:00" },
    advisories: [
      {
        id: "nye-burj-fireworks",
        category: "today",
        title: "New Year's Eve Fireworks & Drone Show at Burj Khalifa",
        publishedAt: "2026-12-31T08:00:00+04:00",
        description: "Ring in 2027 with midnight fireworks across Downtown Dubai."
      },
      {
        id: "roofline-art",
        category: "culture",
        title: "ROOFLINE Sculptural Exhibition at DIFC",
        endDate: "2027-04-30",
        publishedAt: "2026-12-31T08:00:00+04:00",
        description: "Open-air contemporary sculptures along Gate Avenue."
      }
    ]
  };

  const beforeCutoff = curateGuestPayload(nyePayload, {
    now: new Date("2026-12-31T23:50:00+04:00")
  });
  assert.equal(beforeCutoff.payload.advisories.length, 2);

  const afterCutoff = curateGuestPayload(nyePayload, {
    now: new Date("2027-01-01T00:05:00+04:00")
  });
  const idsAfter = afterCutoff.payload.advisories.map((a) => a.id);
  assert.ok(!idsAfter.includes("nye-burj-fireworks"), "NYE item must be purged after 2026-12-31 23:59 GST");
  assert.ok(idsAfter.includes("roofline-art"), "Non-NYE active exhibition must remain");
});

test("100% guest-useful filter excludes internal staff ops, B2B/press releases, developer notices, and wrong-day alerts", () => {
  // Tuesday 15 Dec 2026 GST
  const now = new Date("2026-12-15T10:00:00+04:00");
  const { payload } = curateGuestPayload(
    {
      meta: { updatedAt: "2026-12-15T07:00:00+04:00" },
      advisories: [
        {
          id: "staff-memo",
          category: "picks",
          badge: "Desk Pitch #2 • VIP Table",
          title: "Shift Handover — Internal Staff Memo for Night Audit",
          description: "SOP reminder for concierge roster and RevPAR tracking."
        },
        {
          id: "b2b-earnings",
          category: "dining",
          title: "Press Release: Hospitality Group Posts Q4 2026 Earnings Growth",
          description: "Investor relations update for shareholders following MOU signed at B2B trade summit."
        },
        {
          id: "dev-system-notice",
          category: "tips",
          title: "Cloudflare Worker KV Namespace Deployment Rollback Complete",
          description: "API endpoint cache TTL updated via GitHub Actions webhook."
        },
        {
          id: "wrong-weekday",
          category: "dining",
          badge: "Closed Mondays",
          title: "Monday Michelin Dark-Day Alert: FZN & Birch",
          description: "Closed on Mondays."
        },
        {
          id: "past-embedded-range",
          category: "transit",
          badge: "7–11 Dec • Venue Split",
          title: "GITEX GLOBAL 2026 (Dec 8–11)",
          description: "Event ran Dec 7–11."
        },
        {
          id: "valid-guest-dining",
          category: "dining",
          badge: "Tue–Sat Evenings",
          title: "ISHQ — Intimate 22-Seat Indian Tasting Room",
          chips: ["22 Seats", "DIFC & Oud Metha"],
          guestImpact: "Guest Impact: Chef Nimish Bhatia's 13-course tasting menu at Raffles Dubai offers an unforgettable evening. Desk Action: Brief chauffeurs prior to dispatch."
        }
      ]
    },
    { now }
  );

  assert.equal(payload.advisories.length, 1);
  const kept = payload.advisories[0];
  assert.equal(kept.id, "valid-guest-dining");
  assert.equal(kept.category, "dining");
  assert.equal(kept.categoryLabel, "Dining & Beach");
  assert.ok(!kept.whyWorthVisiting.includes("Desk Action"), "Internal Desk Action must be stripped");
  assert.ok(!kept.whyWorthVisiting.includes("Guest Impact:"), "Internal label prefix must be stripped");
  assert.equal(kept.deskAction, undefined);
});

test("Empty or fully expired KV never falls back to stale static samples and renders evergreen concierge card metadata", async () => {
  // 1. Empty KV
  const resEmpty = await worker.fetch(new Request(`${BASE}/data/advisories.json`), createMockEnv({ kvValue: null }));
  assert.equal(resEmpty.status, 200);
  const dataEmpty = await resEmpty.json();
  assert.deepEqual(dataEmpty.advisories, []);
  assert.equal(dataEmpty.meta.emptyFallback, true);
  assert.equal(
    dataEmpty.meta.fallbackCard.title,
    "Ask Your Concierge Desk for Today's Private Recommendations"
  );

  // 2. KV containing only expired/internal items
  const staleKv = JSON.stringify({
    meta: { updatedAt: "2026-12-01T07:00:00+04:00" },
    advisories: [
      {
        id: "old-item",
        category: "today",
        title: "Old Dec 1 Event",
        endDate: "2026-12-01",
        description: "Expired long ago."
      },
      {
        id: "internal-item",
        category: "picks",
        title: "Internal Staff Shift Handover SOP",
        description: "Internal only."
      }
    ]
  });
  const resStale = await worker.fetch(new Request(`${BASE}/data/advisories.json`), createMockEnv({ kvValue: staleKv }));
  assert.equal(resStale.status, 200);
  const dataStale = await resStale.json();
  assert.deepEqual(dataStale.advisories, []);
  assert.equal(dataStale.meta.emptyFallback, true);

  // 3. POST /api/advisories rejects payloads with zero fresh guest-useful items
  const postRes = await worker.fetch(
    new Request(`${BASE}/api/advisories`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer test-secret-token"
      },
      body: staleKv
    }),
    createMockEnv()
  );
  assert.equal(postRes.status, 400);
  const postErr = await postRes.json();
  assert.match(postErr.error, /no fresh, guest-useful items/i);
});

test("Redesigned index.html enforces Raffles Editorial Magazine palette, centered masthead, editorial spread, 2-row filters, asymmetric magazine grid, reader/shortlist sheets, and zero jargon", () => {
  const htmlPath = path.join(__dirname, "..", "public", "index.html");
  const html = fs.readFileSync(htmlPath, "utf8");

  // Raffles Hotels & Resorts brand palette & typography
  assert.ok(html.includes("#F4F1EA"), "Raffles Warm Ivory #F4F1EA surface required");
  assert.ok(html.includes("#FAF8F4"), "Raffles Soft Alabaster #FAF8F4 surface required");
  assert.ok(html.includes("#141E2B"), "Raffles Heritage Navy #141E2B primary accent required");
  assert.ok(html.includes("#B8965A"), "Raffles Champagne Gold #B8965A accent required");
  assert.ok(html.includes("Asia/Dubai"), "Live Asia/Dubai date required");

  // Asymmetric Today in Dubai spread, stacked Category + Neighborhood filters, and asymmetric 2-column magazine grid (no carousels)
  assert.ok(html.includes('id="todaySpread"'), "Today in Dubai editorial spread required");
  for (const label of ["All", "Today &amp; Tonight", "Dining &amp; Beach", "Culture", "Practical Tips"]) {
    assert.ok(html.includes(label), `Missing category pill '${label}'`);
  }
  assert.ok(html.includes('id="areaFilterRow"'), "Second stacked Neighborhood filter row required");
  assert.ok(html.includes(".magazine-grid"), "Asymmetric editorial magazine grid required");
  assert.ok(html.includes("grid-template-columns: repeat(12"), "12-column asymmetric magazine grid layout required");
  assert.ok(html.includes("card-discover"), "Understated uppercase DISCOVER editorial cue required");
  assert.ok(!html.includes("scroll-snap-type: x mandatory"), "Horizontal snap-scroll carousels must be removed");

  // Pure editorial cards + slide-up Reader Sheet + Header Shortlist + Floating Concierge Bar
  assert.ok(html.includes('id="readerSheet"'), "Slide-up Editorial Reader Sheet required");
  assert.ok(html.includes('id="shortlistBtn"'), "Header Shortlist pill required");
  assert.ok(html.includes('id="shortlistSheet"'), "Slide-up My Dubai Shortlist sheet required");
  assert.ok(html.includes("dgg_shortlist_v1"), "localStorage Shortlist persistence key required");
  assert.ok(html.includes('id="floatingConciergeBar"'), "Floating bottom Concierge bar required");

  // Live Guest Guide Upgrades: AI Concierge, Instant Search, Live Dubai Clock, District Art, Interactive Map
  assert.ok(html.includes('id="askConciergeBtn"'), "Header Ask Concierge button required");
  assert.ok(html.includes('id="conciergeSheet"'), "Slide-up AI Concierge drawer required");
  assert.ok(html.includes("/api/concierge"), "AI Concierge endpoint integration required");
  assert.ok(html.includes('id="dubaiClock"'), "Live Asia/Dubai clock indicator required");
  assert.ok(html.includes('id="searchInput"'), "Instant search input required");
  assert.ok(html.includes('id="districtMapPanel"'), "Interactive Dubai neighborhood map panel required");
  assert.ok(html.includes("card-art"), "Curated district SVG editorial art headers required");

  // Evergreen fallback card copy & zero innerHTML XSS sinks
  assert.ok(
    html.includes("Ask Your Concierge Desk for Today's Private Recommendations"),
    "Missing evergreen concierge fallback headline"
  );
  assert.ok(!html.includes("innerHTML"), "Redesigned UI must not use innerHTML");

  // Audit visible HTML copy for internal/backend jargon
  const visible = html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  for (const forbidden of [
    "Shift Handover",
    "Desk Action",
    "Desk Rules",
    "Internal Hotel Concierge Reference",
    "Cloudflare",
    "Wrangler",
    "Operational Briefing"
  ]) {
    assert.ok(
      !visible.toLowerCase().includes(forbidden.toLowerCase()),
      `Forbidden staff/technical copy '${forbidden}' found in guest index.html`
    );
  }
  assert.ok(!html.includes('role="tablist"'), "Filter toggle button group must not use invalid role='tablist'");
});

test("Regression: rejects stale dated Active badges, corporate AI PR fluff, Jan-Dec year rollover ranges, and dated tips bypassing 72h gate", () => {
  const dec16 = new Date("2026-12-16T09:00:00+04:00");
  const { payload } = curateGuestPayload(
    {
      meta: { updatedAt: "2026-12-16T07:00:00+04:00" },
      advisories: [
        {
          id: "rta-ai-gitex-fluff",
          category: "transit",
          badge: "6 Dec • Active",
          title: "RTA: 13 Initiatives Harnessing AI to Advance Mobility at GITEX GLOBAL 2026",
          description: "Dubai's RTA will take part in GITEX GLOBAL 2026 with 13 initiatives to advance mobility through AI and smart technologies."
        },
        {
          id: "stale-badge-only",
          category: "transit",
          badge: "6 Dec • Active",
          title: "Old December Road Notice",
          description: "Temporary lane realignment from December 6."
        },
        {
          id: "dated-dxb-buffer-alert",
          category: "tips",
          title: "DXB Airport Buffer Advisory",
          publishedAt: "2026-12-10T07:00:00+04:00",
          description: "Old airport buffer alert from 6 days ago."
        },
        {
          id: "fresh-dining-dup",
          category: "dining",
          badge: "Open Tonight",
          title: "ISHQ by Chef Nimish Bhatia",
          description: "Intimate 22-seat tasting menu at Raffles Dubai."
        },
        {
          id: "fresh-dining-dup",
          category: "dining",
          badge: "Open Tonight",
          title: "ISHQ Duplicate Entry",
          description: "Duplicate ID must be removed."
        }
      ]
    },
    { now: dec16 }
  );

  assert.equal(payload.advisories.length, 1);
  assert.equal(payload.advisories[0].id, "fresh-dining-dup");

  // Jan 2027 evaluating an undated "Dec 8–11" range must treat it as Dec 2026 (expired), not Dec 2027
  const jan2027 = new Date("2027-01-03T10:00:00+04:00");
  const rollover = curateGuestPayload(
    {
      meta: { updatedAt: "2027-01-03T07:00:00+04:00" },
      advisories: [
        {
          id: "dec-range-rollover",
          category: "culture",
          badge: "Dec 8–11",
          title: "December Pop-Up (Dec 8–11)",
          description: "Ended in December."
        }
      ]
    },
    { now: jan2027 }
  );
  assert.equal(rollover.payload.advisories.length, 0);
});

test("Regression: urgentBanner preserves endDate across curation cycles and expires cleanly after endDate", () => {
  const input = {
    meta: {
      updatedAt: "2026-12-16T07:00:00+04:00",
      urgentBanner: {
        active: true,
        label: "Movement & Transfer Alert",
        headline: "Al Wasl Road & Al Urouba Street Corridor Diversion",
        summary: "Roadworks add +15–20 mins between Jumeirah and Downtown.",
        detourAdvice: "Desk Action: Route chauffeurs via E11.",
        endDate: "2026-12-31"
      }
    },
    advisories: [
      {
        id: "dress-code",
        category: "compliance",
        title: "Evening Dress Code: Smart Elegant",
        description: "Smart elegant attire from 18:00."
      }
    ]
  };

  const dec16 = curateGuestPayload(input, { now: new Date("2026-12-16T10:00:00+04:00") });
  assert.equal(dec16.payload.meta.urgentBanner.active, true);
  assert.equal(dec16.payload.meta.urgentBanner.endDate, "2026-12-31");

  // Re-curating the stored KV payload on Jan 1, 2027 must deactivate the expired banner
  const jan1 = curateGuestPayload(dec16.payload, { now: new Date("2027-01-01T08:00:00+04:00") });
  assert.equal(jan1.payload.meta.urgentBanner.active, false);
});

test("Regression: HEAD /healthz, HEAD /readyz return empty 200 and GET /favicon.ico returns SVG icon", async () => {
  const env = createMockEnv({ kvValue: '{"advisories":[]}' });
  for (const probe of ["/healthz", "/readyz"]) {
    const res = await worker.fetch(new Request(`${BASE}${probe}`, { method: "HEAD" }), env);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "");
  }
  const fav = await worker.fetch(new Request(`${BASE}/favicon.ico`), env);
  assert.equal(fav.status, 200);
  assert.match(fav.headers.get("content-type"), /^image\/svg\+xml/);
  assert.ok((await fav.text()).includes("<svg"));

  const precomposed = await worker.fetch(new Request(`${BASE}/apple-touch-icon-precomposed.png`), env);
  assert.equal(precomposed.status, 200);

  const prRes = curateGuestPayload(
    {
      meta: { updatedAt: "2026-12-21T07:00:00+04:00" },
      advisories: [
        {
          id: "future-road-pr",
          category: "transit",
          title: "Dubai's Al Mustaqbal Street project to cut drive to DIFC, DWTC from 13 to 6 minutes",
          description: "Multi-year road corridor project planned to cut travel time to DIFC."
        }
      ]
    },
    { now: new Date("2026-12-21T09:00:00+04:00") }
  );
  assert.equal(prRes.payload.advisories.length, 0);
});

test("Editorial photography: curateGuestPayload preserves safe imageUrl/imageAlt and strips unsafe schemes or private hosts", () => {
  const now = new Date("2026-12-30T10:00:00+04:00");
  const { payload } = curateGuestPayload(
    {
      meta: { updatedAt: "2026-12-30T07:00:00+04:00" },
      advisories: [
        {
          id: "safe-local-webp",
          category: "dining",
          title: "ISHQ Tasting Menu at Raffles Dubai",
          description: "Intimate 22-seat tasting menu celebrating modern Indian gastronomy.",
          imageUrl: "/images/dining-michelin.webp",
          imageAlt: "Candlelit tasting table at ISHQ"
        },
        {
          id: "safe-https-override",
          category: "culture",
          title: "ROOFLINE Sculpture Exhibition at DIFC",
          description: "Open-air contemporary sculptures along Gate Avenue.",
          imageUrl: "https://cdn.example.com/editorial/roofline.webp",
          imageAlt: "Open-air bronze sculptures at twilight"
        },
        {
          id: "unsafe-js-scheme",
          category: "dining",
          title: "Ossiano Underwater Tasting",
          description: "Submerged fine dining overlooking Ambassador Lagoon.",
          imageUrl: "javascript:alert(1)",
          imageAlt: "Should be dropped"
        },
        {
          id: "unsafe-data-uri",
          category: "dining",
          title: "J1 Beach Sunlit Afternoon",
          description: "Relaxed coastal cabanas and Mediterranean cuisine.",
          imageUrl: "data:image/svg+xml,<svg/>"
        },
        {
          id: "unsafe-http-loopback",
          category: "tips",
          title: "Evening Dress Code: Smart Elegant",
          description: "Fine dining and DIFC lounges welcome smart elegant attire from 18:00.",
          imageUrl: "https://127.0.0.1/internal.webp"
        },
        {
          id: "unsafe-plain-http",
          category: "tips",
          title: "Dubai Metro & Tram Timings",
          description: "Plan evening departures along Sheikh Zayed Road with ease.",
          imageUrl: "http://example.com/insecure.jpg"
        }
      ]
    },
    { now }
  );

  const byId = new Map(payload.advisories.map((a) => [a.id, a]));
  assert.equal(byId.get("safe-local-webp").imageUrl, "/images/dining-michelin.webp");
  assert.equal(byId.get("safe-local-webp").imageAlt, "Candlelit tasting table at ISHQ");
  assert.equal(byId.get("safe-https-override").imageUrl, "https://cdn.example.com/editorial/roofline.webp");
  assert.equal(byId.get("safe-https-override").imageAlt, "Open-air bronze sculptures at twilight");
  assert.equal(byId.get("unsafe-js-scheme").imageUrl, undefined);
  assert.equal(byId.get("unsafe-js-scheme").imageAlt, undefined);
  assert.equal(byId.get("unsafe-data-uri").imageUrl, undefined);
  assert.equal(byId.get("unsafe-http-loopback").imageUrl, undefined);
  assert.equal(byId.get("unsafe-plain-http").imageUrl, undefined);
});

test("Editorial photography: all 13 curated WebP plates exist, have valid RIFF/WEBP headers under 150KB, and index.html wires mountPhotoPlate", () => {
  const imagesDir = path.join(__dirname, "..", "public", "images");
  const expectedFiles = [
    "hero-dubai-dusk.webp",
    "weather-dubai-horizon.webp",
    "downtown-dubai.webp",
    "difc-gate.webp",
    "palm-jumeirah.webp",
    "jumeirah-coast.webp",
    "jbr-bluewaters.webp",
    "zaabeel-raffles.webp",
    "dubai-creek.webp",
    "dining-michelin.webp",
    "dining-underwater.webp",
    "beach-club-retreat.webp",
    "culture-art-gallery.webp"
  ];

  for (const filename of expectedFiles) {
    const filePath = path.join(imagesDir, filename);
    assert.ok(fs.existsSync(filePath), `Missing WebP asset: ${filename}`);
    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length > 1000 && buf.length < 150 * 1024, `${filename} size ${buf.length}B out of expected bounds`);
    assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF", `${filename} missing RIFF header`);
    assert.equal(buf.subarray(8, 12).toString("ascii"), "WEBP", `${filename} missing WEBP signature`);
  }

  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  assert.ok(html.includes("function mountPhotoPlate("), "mountPhotoPlate helper required");
  assert.ok(html.includes("function selectEditorialPhoto("), "selectEditorialPhoto helper required");
  assert.ok(html.includes("/images/hero-dubai-dusk.webp"), "Masthead hero photography required");
  assert.ok(html.includes("/images/weather-dubai-horizon.webp"), "Weather spread photography required");
  assert.ok(!html.includes("innerHTML"), "Must maintain zero innerHTML sinks");
});

test("Editorial photography: selectEditorialPhoto respects word boundaries and pairs landmarks accurately without chapter duplicates", async () => {
  const vm = await import("node:vm");
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const m = html.match(/var EDITORIAL_PHOTOS =[\s\S]*?function resolveCanonicalArea\(areaText\)[\s\S]*?\n      \}/);
  assert.ok(m, "Editorial photo helpers block must exist in index.html");
  const ctx = { URL };
  vm.runInNewContext(m[0], ctx);

  // Al Maktoum Bridge mentioning "operates" / "starting" must map to dubai-creek, never culture-art-gallery
  const bridge = ctx.selectEditorialPhoto({
    id: "al-maktoum-bridge-schedule",
    category: "tips",
    area: "Dubai Creek",
    title: "Al Maktoum Bridge Overnight Closures",
    description: "Floating Bridge operates nearby starting at 01:00."
  }, Object.create(null));
  assert.equal(bridge.key, "dubai-creek");

  // Dining chapter: FZN -> dining-michelin, DIFC Michelin -> difc-gate, St. Regis The Palm NYE -> palm-jumeirah
  const diningUsed = Object.create(null);
  const fzn = ctx.selectEditorialPhoto({
    id: "fzn-michelin-reopens",
    category: "dining",
    area: "Palm Jumeirah",
    title: "FZN by Björn Frantzén (3★ MICHELIN)",
    description: "Smart elegant dress code for this 27-seat tasting menu."
  }, diningUsed);
  const difcSlate = ctx.selectEditorialPhoto({
    id: "tuesday-michelin-dark-day",
    category: "dining",
    area: "DIFC",
    title: "MICHELIN 2026 Full Starred Slate Open Tonight",
    description: "All Michelin restaurants operate normally tonight across DIFC."
  }, diningUsed);
  const stRegisPalm = ctx.selectEditorialPhoto({
    id: "st-regis-palm-nye",
    category: "dining",
    area: "Palm Jumeirah",
    title: "The St. Regis Dubai, The Palm New Year's Eve staycation",
    description: "Celebrate New Year's Eve overlooking the Palm."
  }, diningUsed);
  assert.equal(fzn.key, "dining-michelin");
  assert.equal(difcSlate.key, "difc-gate");
  assert.equal(stRegisPalm.key, "palm-jumeirah");

  // Burj Khalifa NYE road closures -> downtown-dubai; Dress Code -> difc-gate
  const tipsUsed = Object.create(null);
  const alWasl = ctx.selectEditorialPhoto({
    id: "al-wasl-diversion",
    category: "tips",
    area: "Downtown Dubai",
    title: "Al Wasl Road & Al Urouba Street Corridor Bottleneck",
    description: "Route via E11 or Jumeirah Beach Road."
  }, tipsUsed);
  const nyeBurj = ctx.selectEditorialPhoto({
    id: "kt-nye-burj",
    category: "tips",
    area: "Downtown Dubai",
    title: "Dubai New Year's Eve 2027: How to get to and from Burj Khalifa",
    description: "Downtown roads close from 4pm."
  }, tipsUsed);
  const dressCode = ctx.selectEditorialPhoto({
    id: "dress-code-mandates",
    category: "tips",
    area: "DIFC",
    title: "Evening Dress Code: Smart Elegant & Cocktail",
    description: "Fine dining and DIFC lounges welcome smart elegant attire."
  }, tipsUsed);
  assert.equal(alWasl.key, "jumeirah-coast");
  assert.equal(nyeBurj.key, "downtown-dubai");
  assert.equal(dressCode.key, "difc-gate");
});



