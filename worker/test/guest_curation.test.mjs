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

test("Redesigned index.html enforces five-star editorial palette, single-row filter pills, evergreen card, and zero jargon", () => {
  const htmlPath = path.join(__dirname, "..", "public", "index.html");
  const html = fs.readFileSync(htmlPath, "utf8");

  // Palette & typography
  assert.ok(html.includes("#FAF8F4"), "Warm ivory #FAF8F4 surface required");
  assert.ok(html.includes("#0C1018"), "Obsidian #0C1018 header required");
  assert.ok(html.includes("#C8A45D"), "Champagne gold #C8A45D accent required");
  assert.ok(html.includes("Asia/Dubai"), "Live Asia/Dubai date required");

  // Exact single-row filter pills
  for (const label of ["All", "Today &amp; Tonight", "Dining &amp; Beach", "Culture", "Practical Tips"]) {
    assert.ok(html.includes(label), `Missing category pill '${label}'`);
  }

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
});
