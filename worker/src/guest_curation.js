// Strict Asia/Dubai (GST) Freshness Gate & 100% Guest-Useful Content Curation Engine.
// Applied on both KV writes and live /data/advisories.json responses so stale or
// internal/B2B/system notices can never be published to hotel guests.

export const TRANSIENT_MAX_AGE_MS = 72 * 60 * 60 * 1000;
export const NYE_CUTOFF_DUBAI_ISO = "2026-12-31";
export const EVERGREEN_FALLBACK_CARD = Object.freeze({
  title: "Ask Your Concierge Desk for Today's Private Recommendations",
  subtitle:
    "With gracious service that anticipates your every need, our concierge team is standing by for handpicked gastronomy, art & culture, sunlit retreats, and private chauffeurs across Dubai."
});

export const GUEST_CATEGORY_LABELS = Object.freeze({
  today: "Today & Tonight",
  dining: "Dining & Beach",
  culture: "Culture",
  tips: "Practical Tips"
});

const MONTH_INDEX = Object.freeze({
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
});

const WEEKDAYS = [
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"
];

// Hard-exclude non-guest items: internal staff operations, B2B/press releases, developer/system notices.
const INTERNAL_STAFF_RE = /\b(shift handover|internal staff|staff memo|staff briefing|standard operating procedure|\bsop\b|desk pitch\s*#?\d*|proactive desk picks?|housekeeping roster|night audit|back[- ]of[- ]house|internal hotel concierge reference|staff training|occupancy report|revpar|shift lead|payroll|employee roster|internal ops)\b/i;

const B2B_CORPORATE_RE = /\b(press release|\bb2b\b|q[1-4]\s*(?:20\d\d\s*)?earnings|quarterly revenue|shareholders?|investor relations|\bipo\b|series [a-d] funding|merger and acquisition|mou signed|memorandum of understanding|industry conference|hospitality conference|trade delegation|corporate governance|procurement|\brfp\b|tender notice|b2b trade|supplier summit|stakeholder briefing|initiatives harnessing ai|smart technologies|takes? part in gitex|will take part in gitex|digital transformation|sustainability report|project to cut drive|will cut travel time|to slash travel time|to cut commute|contract awarded for|development project awarded|master plan unveiled)\b/i;

const DEVELOPER_SYSTEM_RE = /\b(cloudflare|wrangler|kv namespace|github actions|webhook|api endpoint|deployment rollback|cron trigger|cache ttl|http\s*[45]\d\d|ssl certificate|dns propagation|schema migration|status page|server error|kubernetes|dockerfile|git commit|pull request|worker script|debug log|stack trace|system notice|maintenance window.*server)\b/i;

const NYE_ITEM_RE = /\b(new year'?s?\s*eve|\bnye\b|ring in 2027|countdown.*2027|31\s*dec(?:ember)?|dec(?:ember)?\s*31)\b/i;

const EVERGREEN_HINT_RE = /\b(dress code|smart elegant|curfew|21\+|age limit|beach club.*deposit|daybed.*deposit|etiquette|metro.*hours|airport.*buffer|dxb.*buffer|ramadan etiquette)\b/i;

const AREA_DETECTORS = [
  [/\bdifc\b|gate village|gate avenue|emirates towers/i, "DIFC"],
  [/downtown|burj khalifa|dubai mall|dubai opera|address downtown|fashion avenue/i, "Downtown Dubai"],
  [/palm jumeirah|atlantis|w dubai.*palm|nakheel/i, "Palm Jumeirah"],
  [/bluewaters|\bjbr\b|dubai marina/i, "JBR & Bluewaters"],
  [/j1 beach|jumeirah|al wasl|madinat|umm suqeim|city walk|wasl 51/i, "Jumeirah"],
  [/one za'?abeel|za'?abeel|raffles dubai|wafi|bur dubai|sheikh rashid/i, "Za'abeel & Oud Metha"],
  [/dubai creek|al maktoum bridge|garhoud|deira|al seef|dubai frame/i, "Dubai Creek"],
  [/global village/i, "Dubailand"],
  [/expo city/i, "Expo City Dubai"],
  [/\bdxb\b|airport/i, "Dubai International (DXB)"]
];

export function getDubaiDateIso(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dubai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

export function getDubaiWeekday(now = new Date()) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dubai",
    weekday: "long"
  }).format(now).toLowerCase();
}

export function formatDubaiDisplayDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(now);
}

export function toDubaiDateIso(value) {
  if (!value) return null;
  const raw = String(value).trim();
  const isoDateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    return `${isoDateOnly[1]}-${isoDateOnly[2]}-${isoDateOnly[3]}`;
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return getDubaiDateIso(new Date(ms));
}

function parseTimestampMs(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const ms = Date.parse(`${raw}T00:00:00+04:00`);
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function resolveYearForMonth(month, explicitYear, refYear, refMonth) {
  if (explicitYear) return Number(explicitYear);
  if (refMonth >= 10 && month <= 4) return refYear + 1;
  if (refMonth <= 2 && month >= 10) return refYear - 1;
  return refYear;
}

/**
 * Extracts explicit "Thru Dec 27" / "Through April 30, 2027" / "Dec 8–11" end dates
 * from badge/title copy so obviously elapsed seasonal items are never shown.
 */
function extractEmbeddedEndDateIso(text, todayIso) {
  if (!text) return null;
  const refYear = Number(todayIso.slice(0, 4));
  const refMonth = Number(todayIso.slice(5, 7));

  // Pattern A: "Thru Dec 27", "Through Apr 30, 2027", "Until Jan 17"
  const thruMatch = text.match(
    /\b(?:thru|through|until|ends?)\s+([a-z]{3,9})\s+(\d{1,2})(?:,?\s*(\d{4}))?\b/i
  );
  if (thruMatch) {
    const month = MONTH_INDEX[thruMatch[1].toLowerCase()];
    const day = Number(thruMatch[2]);
    if (month && day >= 1 && day <= 31) {
      const year = resolveYearForMonth(month, thruMatch[3], refYear, refMonth);
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // Pattern B: "Dec 8–11" or "7–11 Dec"
  const rangeMonthFirst = text.match(
    /\b([a-z]{3,9})\s+\d{1,2}\s*[–-]\s*(\d{1,2})(?:,?\s*(\d{4}))?\b/i
  );
  if (rangeMonthFirst) {
    const month = MONTH_INDEX[rangeMonthFirst[1].toLowerCase()];
    const endDay = Number(rangeMonthFirst[2]);
    if (month && endDay >= 1 && endDay <= 31) {
      const year = resolveYearForMonth(month, rangeMonthFirst[3], refYear, refMonth);
      return `${year}-${pad2(month)}-${pad2(endDay)}`;
    }
  }

  const rangeDayFirst = text.match(
    /\b\d{1,2}\s*[–-]\s*(\d{1,2})\s+([a-z]{3,9})(?:\s+(\d{4}))?\b/i
  );
  if (rangeDayFirst) {
    const endDay = Number(rangeDayFirst[1]);
    const month = MONTH_INDEX[rangeDayFirst[2].toLowerCase()];
    if (month && endDay >= 1 && endDay <= 31) {
      const year = resolveYearForMonth(month, rangeDayFirst[3], refYear, refMonth);
      return `${year}-${pad2(month)}-${pad2(endDay)}`;
    }
  }

  return null;
}

/**
 * Extracts single-date news badges like "6 Dec • Active" or "Dec 6 • Active"
 * so undated stale news items cannot slip past the 72-hour freshness window.
 */
function extractDatedBadgeMs(badgeText, todayIso) {
  if (!badgeText) return null;
  const refYear = Number(todayIso.slice(0, 4));
  const refMonth = Number(todayIso.slice(5, 7));

  const dmy = badgeText.match(/^\s*(\d{1,2})\s+([a-z]{3,9})(?:\s+(\d{4}))?\s*[•|·-]\s*active\b/i);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = MONTH_INDEX[dmy[2].toLowerCase()];
    if (month && day >= 1 && day <= 31) {
      const year = resolveYearForMonth(month, dmy[3], refYear, refMonth);
      return parseTimestampMs(`${year}-${pad2(month)}-${pad2(day)}T23:59:59+04:00`);
    }
  }

  const mdy = badgeText.match(/^\s*([a-z]{3,9})\s+(\d{1,2})(?:,?\s*(\d{4}))?\s*[•|·-]\s*active\b/i);
  if (mdy) {
    const month = MONTH_INDEX[mdy[1].toLowerCase()];
    const day = Number(mdy[2]);
    if (month && day >= 1 && day <= 31) {
      const year = resolveYearForMonth(month, mdy[3], refYear, refMonth);
      return parseTimestampMs(`${year}-${pad2(month)}-${pad2(day)}T23:59:59+04:00`);
    }
  }

  return null;
}

export function isEvergreenPracticalItem(item) {
  if (!item || typeof item !== "object") return false;
  if (item.evergreen === true) return true;
  if (item.transient === true) return false;
  const rawCat = String(item.category || "").trim().toLowerCase();
  if (rawCat === "compliance" || rawCat === "etiquette") return true;
  if (item.publishedAt || item.eventDate || item.endDate || item.expiresAt) return false;
  const combined = `${item.id || ""} ${item.title || ""} ${item.badge || ""}`;
  return EVERGREEN_HINT_RE.test(combined);
}

/**
 * Evaluates all strict Asia/Dubai freshness rules on a single item.
 * Returns { fresh: boolean, reason?: string }.
 */
export function evaluateItemFreshness(item, now = new Date(), payloadMeta = {}) {
  const todayIso = getDubaiDateIso(now);
  const todayWeekday = getDubaiWeekday(now);
  const nowMs = now.getTime();
  const titleBadge = `${item.title || ""} ${item.badge || ""}`;
  const fullText = `${item.id || ""} ${titleBadge} ${item.description || ""} ${item.guestImpact || ""} ${(Array.isArray(item.chips) ? item.chips.join(" ") : "")}`;

  // 1. Explicit endDate / expiresAfter strictly before today in Asia/Dubai
  const explicitEnd = toDubaiDateIso(item.endDate || item.expiresAfter);
  if (explicitEnd && explicitEnd < todayIso) {
    return { fresh: false, reason: "endDate_expired" };
  }

  // 2. Explicit eventDate strictly before today in Asia/Dubai (unless endDate extends it)
  const explicitEvent = toDubaiDateIso(item.eventDate);
  if (explicitEvent && explicitEvent < todayIso && (!explicitEnd || explicitEnd < todayIso)) {
    return { fresh: false, reason: "eventDate_expired" };
  }

  // 3. Explicit expiresAt timestamp in the past
  const explicitExpiresAtMs = parseTimestampMs(item.expiresAt);
  if (explicitExpiresAtMs !== null && explicitExpiresAtMs < nowMs) {
    return { fresh: false, reason: "expiresAt_expired" };
  }

  // 4. NYE cutoff: reject any NYE item after 2026-12-31 23:59 GST
  if (todayIso > NYE_CUTOFF_DUBAI_ISO && NYE_ITEM_RE.test(fullText)) {
    return { fresh: false, reason: "nye_post_cutoff" };
  }

  // 5. Embedded past range / end-date in title or badge (e.g. "7–11 Dec" on Dec 15)
  const embeddedEnd = extractEmbeddedEndDateIso(titleBadge, todayIso);
  if (embeddedEnd && embeddedEnd < todayIso) {
    return { fresh: false, reason: "embedded_date_expired" };
  }

  // 6. Wrong-weekday closure/pivot alert (e.g., "Monday Dark-Day Alert" on Tuesday)
  if (/\b(dark[- ]day alert|vip pivot|closed (?:mon|tue|wed|thu|fri|sat|sun)[a-z]*s?)\b/i.test(titleBadge)) {
    const mentionedDays = WEEKDAYS.filter((d) => new RegExp(`\\b${d}s?\\b`, "i").test(titleBadge));
    if (mentionedDays.length === 1 && mentionedDays[0] !== todayWeekday) {
      return { fresh: false, reason: "wrong_weekday_alert" };
    }
  }

  // 7. Transient advisory 72-hour maximum age check
  if (!isEvergreenPracticalItem(item)) {
    const itemTs =
      parseTimestampMs(item.publishedAt) ??
      parseTimestampMs(item.updatedAt) ??
      parseTimestampMs(item.generatedAt) ??
      parseTimestampMs(item.timestamp) ??
      extractDatedBadgeMs(String(item.badge || item.timing || ""), todayIso);

    if (itemTs !== null && nowMs - itemTs > TRANSIENT_MAX_AGE_MS) {
      return { fresh: false, reason: "transient_older_than_72h" };
    }

    // If item carries no own timestamp, enforce payload-level freshness if older than 72h
    if (itemTs === null) {
      const metaTs =
        parseTimestampMs(payloadMeta?.updatedAt) ??
        parseTimestampMs(payloadMeta?.generatedAt);
      if (metaTs !== null && nowMs - metaTs > TRANSIENT_MAX_AGE_MS) {
        return { fresh: false, reason: "payload_older_than_72h" };
      }
    }
  }

  return { fresh: true };
}

/**
 * Evaluates whether an item is 100% guest-useful (excluding internal staff ops,
 * B2B/corporate press releases, and developer/system notices).
 */
export function evaluateGuestUtility(item) {
  if (!item || typeof item !== "object") {
    return { useful: false, reason: "invalid_item" };
  }
  const rawCat = String(item.category || "").trim().toLowerCase();
  if (rawCat === "internal" || rawCat === "staff" || rawCat === "system" || rawCat === "b2b") {
    return { useful: false, reason: "non_guest_category" };
  }

  // Check primary visible fields (title, badge, categoryLabel, guestImpact/description)
  const coreText = [
    item.title || "",
    item.badge || "",
    item.whyWorthVisiting || item.guestImpact || item.description || ""
  ].join(" ");

  if (DEVELOPER_SYSTEM_RE.test(coreText)) {
    return { useful: false, reason: "developer_or_system_notice" };
  }
  if (B2B_CORPORATE_RE.test(coreText)) {
    return { useful: false, reason: "b2b_or_press_release" };
  }
  if (INTERNAL_STAFF_RE.test(coreText)) {
    return { useful: false, reason: "internal_staff_ops" };
  }

  // Filter out pure internal desk-pitch items whose label/title is staff-only
  if (
    /\bdesk pitch\b/i.test(`${item.title || ""} ${item.badge || ""}`) ||
    /\bshift handover\b/i.test(`${item.title || ""} ${item.categoryLabel || ""}`)
  ) {
    return { useful: false, reason: "internal_desk_pitch" };
  }

  return { useful: true };
}

function cleanGuestProse(rawText) {
  if (!rawText) return "";
  let text = String(rawText).trim();
  // Remove internal staff prefixes & trailing Desk Action directives
  text = text.replace(/\bDesk Action\s*:[\s\S]*$/i, "").trim();
  text = text.replace(/^Guest Impact\s*:\s*/i, "").trim();
  text = text.replace(/\bproactively (?:pitch|steer|offer)\b/gi, "consider");
  text = text.replace(/\bbrief chauffeurs prior to dispatch[^.]*\.\s*/gi, "");
  text = text.replace(/\s{2,}/g, " ").trim();
  return text;
}

function inferGuestCategory(item) {
  const rawCat = String(item.category || "").trim().toLowerCase();
  if (rawCat in GUEST_CATEGORY_LABELS) return rawCat;

  const text = `${item.id || ""} ${item.title || ""} ${item.badge || ""} ${item.description || ""}`;

  // Practical tips: dress code, etiquette, bridge/road/airport/metro logistics
  if (rawCat === "compliance") return "tips";
  if (
    rawCat === "transit" &&
    /\b(diversion|bridge|closure|metro|tram|airport|dxb|buffer|parking|road|traffic|rta|bus)\b/i.test(text)
  ) {
    return "tips";
  }

  // Today & Tonight: live weather, fireworks/drones, tonight reopenings, festive shows
  if (
    /\b(weather|clear skies|tonight|reopens tonight|fireworks|drone shows?|today\s*•)\b/i.test(text)
  ) {
    return "today";
  }

  // Culture: check explicit cultural venues/events before dining so "pre-theatre dining" stays in Culture
  if (
    rawCat === "lifestyle" ||
    /\b(opera|orchestra|concert|exhibition|gallery|museum|heritage|roofline)\b/i.test(`${item.title || ""} ${item.badge || ""}`)
  ) {
    return "culture";
  }

  // Dining & Beach
  if (
    rawCat === "dining" ||
    /\b(michelin|restaurant|tasting|chef|izakaya|brasserie|beach club|sunset|dining|gala dinner|terrace)\b/i.test(text)
  ) {
    return "dining";
  }

  // Culture fallback for broad description terms
  if (/\b(opera|orchestra|concert|exhibition|gallery|museum|art|heritage|festival|market|culture|roofline)\b/i.test(text)) {
    return "culture";
  }

  return rawCat === "picks" ? "today" : "tips";
}

function inferArea(item) {
  if (typeof item.area === "string" && item.area.trim()) {
    return item.area.trim().slice(0, 60);
  }
  const haystack = `${item.title || ""} ${item.description || ""} ${item.guestImpact || ""} ${(Array.isArray(item.chips) ? item.chips.join(" ") : "")}`;
  for (const [re, label] of AREA_DETECTORS) {
    if (re.test(haystack)) return label;
  }
  return "Dubai";
}

function inferTiming(item) {
  if (typeof item.timing === "string" && item.timing.trim()) {
    return item.timing.trim().slice(0, 60);
  }
  const badge = String(item.badge || "").trim();
  if (badge && !/\b(desk|sop|ops|standard ops|advisory)\b/i.test(badge)) {
    return badge.slice(0, 60);
  }
  const chips = Array.isArray(item.chips) ? item.chips : [];
  const timeChip = chips.find((c) => /\d{1,2}:\d{2}|daily|tonight|thru|dec|jan|21\+|min|hours?/i.test(String(c)));
  if (timeChip) return String(timeChip).trim().slice(0, 60);
  return "Daily";
}

function cleanGuestChips(chips) {
  if (!Array.isArray(chips)) return [];
  return chips
    .map((c) => String(c || "").trim())
    .filter(Boolean)
    .filter((c) => !/\b(rta official|dark[- ]day checked|dispatch|desk|sop|standard ops)\b/i.test(c))
    .slice(0, 3);
}

const LOCAL_IMAGE_PATH_RE = /^\/images\/[a-z0-9][a-z0-9-]*\.(?:webp|jpg|jpeg|png)$/i;
const PRIVATE_HOST_RE = /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?|172\.(?:1[6-9]|2\d|3[01])\.)/i;

/**
 * Validates optional editorial photo overrides: allows safe local /images/*.webp paths
 * or public https:// URLs without embedded credentials, control chars, or angle brackets.
 */
export function sanitizeImageUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return "";
  if (/[\s<>"'`\\]/.test(trimmed)) return "";
  if (LOCAL_IMAGE_PATH_RE.test(trimmed)) return trimmed;
  if (!/^https:\/\//i.test(trimmed)) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    if (!parsed.hostname || PRIVATE_HOST_RE.test(parsed.hostname)) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Curates an incoming or stored advisories payload for five-star guest consumption.
 * Strips expired, >72h stale, post-NYE, and non-guest/internal items.
 * Never injects hardcoded stale fallback items.
 */
export function curateGuestPayload(rawPayload, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const defaults = options.defaults || {
    conciergePhone: "+97143149511",
    conciergePhoneDisplay: "+971 4 314 9511",
    whatsappNumber: "97143149511"
  };

  const todayIso = getDubaiDateIso(now);
  const dateDisplay = formatDubaiDisplayDate(now);
  const rawMeta = rawPayload && typeof rawPayload.meta === "object" && rawPayload.meta ? rawPayload.meta : {};
  const rawList = Array.isArray(rawPayload?.advisories) ? rawPayload.advisories : [];

  const curatedItems = [];
  const rejected = [];
  const seenIds = new Set();

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== "object") continue;

    const utility = evaluateGuestUtility(item);
    if (!utility.useful) {
      rejected.push({ id: item.id || `item-${i}`, reason: utility.reason });
      continue;
    }

    const freshness = evaluateItemFreshness(item, now, rawMeta);
    if (!freshness.fresh) {
      rejected.push({ id: item.id || `item-${i}`, reason: freshness.reason });
      continue;
    }

    const category = inferGuestCategory(item);
    const categoryLabel = GUEST_CATEGORY_LABELS[category];
    const prose = cleanGuestProse(item.whyWorthVisiting || item.guestImpact || item.description || "");
    if (!prose) {
      rejected.push({ id: item.id || `item-${i}`, reason: "empty_guest_copy" });
      continue;
    }

    const title = String(item.title || "")
      .trim()
      .replace(/^RTA:\s*/i, "")
      .replace(/\s*—\s*Desk.*$/i, "")
      .slice(0, 140);
    if (!title) continue;

    const timing = inferTiming(item);
    const area = inferArea(item);
    const badgeTone = ["emerald", "amber", "neutral"].includes(String(item.badgeTone || "").toLowerCase())
      ? String(item.badgeTone).toLowerCase()
      : category === "tips" ? "neutral" : "emerald";

    const id = String(item.id || `guest-item-${i + 1}`).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || `guest-item-${i + 1}`;
    if (seenIds.has(id)) {
      rejected.push({ id, reason: "duplicate_id" });
      continue;
    }
    seenIds.add(id);

    const curated = {
      id,
      category,
      categoryLabel,
      timing,
      area,
      badge: timing,
      badgeTone,
      title,
      whyWorthVisiting: prose.slice(0, 420),
      description: prose.slice(0, 420),
      chips: cleanGuestChips(item.chips)
    };

    const safeImg = sanitizeImageUrl(item.imageUrl);
    if (safeImg) {
      curated.imageUrl = safeImg;
      const safeAlt = String(item.imageAlt || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
      if (safeAlt) curated.imageAlt = safeAlt;
    }

    if (item.endDate) curated.endDate = String(item.endDate).trim();
    if (item.eventDate) curated.eventDate = String(item.eventDate).trim();
    if (item.publishedAt) curated.publishedAt = String(item.publishedAt).trim();
    if (item.expiresAt) curated.expiresAt = String(item.expiresAt).trim();
    if (isEvergreenPracticalItem(item)) curated.evergreen = true;

    curatedItems.push(curated);
  }

  // Sanitize optional urgent travel banner (must also be fresh & guest-useful, zero "Desk Action")
  let urgentBanner = { active: false, label: "", headline: "", summary: "", detourAdvice: "" };
  const rawBanner = rawMeta.urgentBanner;
  if (rawBanner && typeof rawBanner === "object" && rawBanner.active && String(rawBanner.headline || "").trim()) {
    const bannerProbe = {
      title: rawBanner.headline,
      badge: rawBanner.label,
      description: rawBanner.summary,
      endDate: rawBanner.endDate,
      eventDate: rawBanner.eventDate,
      publishedAt: rawBanner.publishedAt,
      expiresAt: rawBanner.expiresAt
    };
    if (
      evaluateGuestUtility(bannerProbe).useful &&
      evaluateItemFreshness(bannerProbe, now, rawMeta).fresh
    ) {
      const cleanDetour = String(rawBanner.detourAdvice || "")
        .replace(/^Desk Action\s*:\s*/i, "Travel Tip: ")
        .replace(/\bRoute chauffeurs\b/gi, "Ask your driver to route")
        .replace(/\ba\s+(\d+[–-]\d+\s*min)\s+dispatch buffer\b/gi, "$1 of extra travel time")
        .replace(/\bdispatch buffer\b/gi, "extra travel time")
        .trim();
      urgentBanner = {
        active: true,
        label: "Around Town",
        headline: String(rawBanner.headline).trim().slice(0, 140),
        summary: cleanGuestProse(rawBanner.summary).slice(0, 280),
        detourAdvice: cleanDetour.slice(0, 260)
      };
      if (rawBanner.endDate) urgentBanner.endDate = String(rawBanner.endDate).trim();
      if (rawBanner.eventDate) urgentBanner.eventDate = String(rawBanner.eventDate).trim();
      if (rawBanner.publishedAt) urgentBanner.publishedAt = String(rawBanner.publishedAt).trim();
      if (rawBanner.expiresAt) urgentBanner.expiresAt = String(rawBanner.expiresAt).trim();
    }
  }

  const meta = {
    dateDisplay,
    dubaiDateIso: todayIso,
    statusPill: "Curated for Today",
    conciergePhone: String(rawMeta.conciergePhone || defaults.conciergePhone).trim(),
    conciergePhoneDisplay: String(rawMeta.conciergePhoneDisplay || defaults.conciergePhoneDisplay).trim(),
    whatsappNumber: String(rawMeta.whatsappNumber || defaults.whatsappNumber).trim(),
    urgentBanner,
    emptyFallback: curatedItems.length === 0,
    fallbackCard: EVERGREEN_FALLBACK_CARD,
    ttlSeconds: Number(rawMeta.ttlSeconds) || 86400
  };

  if (typeof rawMeta.updatedAt === "string" && rawMeta.updatedAt.trim()) {
    meta.updatedAt = rawMeta.updatedAt.trim();
  }
  if (typeof rawMeta.expiresAt === "string" && rawMeta.expiresAt.trim()) {
    meta.expiresAt = rawMeta.expiresAt.trim();
  }

  return {
    payload: { meta, advisories: curatedItems },
    stats: {
      inputCount: rawList.length,
      keptCount: curatedItems.length,
      rejectedCount: rejected.length,
      rejected
    }
  };
}
