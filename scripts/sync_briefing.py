#!/usr/bin/env python3
"""Daily Dubai Concierge Desk Operational Briefing live scraper & publisher.

Implements the Dubai Concierge Desk Daily Operational Briefing Protocol:
  1. Executive Desk Summary (Top 5 Shift-Handover Takeaways)
  2. Guest Movement & Transfer Advisory (Guest Impact + Desk Action)
  3. Dining & Culinary Intelligence (Now Open, On the Radar, Michelin & Chef Watch)
  4. Luxury Lifestyle, Culture & VIP Access
  5. Proactive Desk Recommendations (3-5 Picks)
  + Evergreen Desk Rules (Dress Code, Curfews, Beach Club Hold Protocols)

Monitors 6 vetted zero-dependency Dubai sources concurrently:
  - Open-Meteo Dubai Weather API (live temps, wind gusts, rain, fog/UV)
  - RTA Official Newsroom (rta.ae — road closures, diversions, Metro/marine)
  - Government of Dubai Media Office (mediaoffice.ae — official civic/event notices)
  - Khaleej Times UAE RSS (verified civic/transit/airport alerts)
  - What's On Dubai RSS (filtered strictly to luxury hospitality & Michelin/Opera)
  - Time Out Dubai WP-JSON API (filtered strictly to luxury dining & VIP culture)

Publishes compiled briefing JSON to:
  https://dubai-guest-guide.stharanga89.workers.dev/api/advisories
using Authorization: Bearer $CONCIERGE_TOKEN.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

_OBJECT_ACTION_RE = re.compile(r"^[a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)+$")
_LEGACY_TRIGGER_ALIASES = {
    "cli": "cli_invoked",
    "cron": "cron_triggered",
    "edge-failsafe": "failsafe_executed",
    "edge_failsafe": "failsafe_executed",
    "failsafe": "failsafe_executed",
    "pull_request": "pull_request_opened",
    "push": "branch_pushed",
    "repository_dispatch": "repository_dispatched",
    "schedule": "schedule_triggered",
    "workflow_dispatch": "workflow_dispatched",
}
_APPROVED_TRIGGER_ACTIONS = {
    "dispatched",
    "executed",
    "invoked",
    "opened",
    "pushed",
    "requested",
    "scheduled",
    "triggered",
}


def normalize_trigger_name(raw: str) -> str:
    """Normalize a platform or caller trigger identifier into canonical snake_case object_action."""
    cleaned = str(raw or "").strip().lower()[:48]
    if not cleaned:
        return "cli_invoked"
    if cleaned in _LEGACY_TRIGGER_ALIASES:
        return _LEGACY_TRIGGER_ALIASES[cleaned]
    snake = re.sub(r"[^a-z0-9]+", "_", cleaned).strip("_")
    if snake in _LEGACY_TRIGGER_ALIASES:
        return _LEGACY_TRIGGER_ALIASES[snake]
    if _OBJECT_ACTION_RE.match(snake) and snake.split("_")[-1] in _APPROVED_TRIGGER_ACTIONS:
        return snake
    return "system_triggered"

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

from sources.civic_transit import (
    fetch_khaleej_times_uae,
    fetch_mediaoffice_news,
    fetch_rta_news,
)
from sources.common import (
    AdvisoryCandidate,
    SourceReport,
    compute_payload_hash,
    fetch_json,
    format_dubai_date,
    format_dubai_time,
    is_similar_advisory,
    now_gst,
    parse_iso_date,
    post_json,
    safe_plain_text,
)
from sources.dining_events import (
    fetch_timeout_dubai,
    fetch_whatson_dubai,
)
from sources.weather import fetch_dubai_weather

DEFAULT_READ_URL = "https://dubai-guest-guide.stharanga89.workers.dev/data/advisories.json"
DEFAULT_PUBLISH_URL = "https://dubai-guest-guide.stharanga89.workers.dev/api/advisories"
DEFAULT_PREWARM_URL = "https://dubai-guest-guide.stharanga89.workers.dev/api/prewarm"
DEFAULT_PREWARM_LANGUAGES = ("ar", "ru", "fr", "zh")
DEFAULT_CURATED_PATH = REPO_ROOT / "data" / "curated_advisories.json"

MAX_TRANSIT_CARDS = 6
MAX_DINING_CARDS = 5
MAX_LIFESTYLE_CARDS = 3
MAX_PICKS_CARDS = 4


def _env_bool(name: str, default: bool = False) -> bool:
    val = os.environ.get(name)
    if val is None:
        return default
    return val.strip().lower() in ("1", "true", "yes", "on")


def _write_step_summary(markdown: str) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not summary_path:
        return
    try:
        with open(summary_path, "a", encoding="utf-8") as fh:
            fh.write(markdown.rstrip() + "\n")
    except OSError as exc:
        print(f"Warning: could not write GITHUB_STEP_SUMMARY: {exc}", file=sys.stderr)


def _is_in_window(item: dict[str, Any], today: dt.date) -> bool:
    start = parse_iso_date(str(item.get("startDate") or ""))
    end = parse_iso_date(str(item.get("endDate") or ""))
    if start and today < start:
        return False
    if end and today > end:
        return False
    return True


def _load_curated(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def _fetch_baseline(url: str) -> dict[str, Any]:
    try:
        data = fetch_json(url, timeout=15, retries=1)
        if isinstance(data, dict):
            return data
    except Exception as exc:
        print(f"Warning: could not fetch live baseline from {url}: {exc}", file=sys.stderr)
    return {}


def _build_airport_card(today: dt.date, has_urgent_traffic: bool) -> dict[str, Any]:
    is_weekend = today.weekday() in (4, 5, 6)
    if has_urgent_traffic:
        badge = "Peak Event Buffers"
        tone = "amber"
        impact = "Major city events and active road diversions add congestion along E11 and airport approaches."
        action = "Dispatch DXB transfers 3h pre-flight from Downtown/DIFC and 3.5h from Palm Jumeirah/JBR; standard RTA paid parking is active."
    elif is_weekend:
        badge = "Weekend Peak Buffers"
        tone = "neutral"
        impact = "Weekend departures peak between 17:00 and 23:00 across DXB Terminals 1 & 3."
        action = "Allow 3h pre-flight from Downtown/DIFC and 3.5h from Palm Jumeirah/JBR, or advise Dubai Metro Red Line for light-luggage guests."
    else:
        badge = "Daily Transfer Guide"
        tone = "neutral"
        impact = "Routine peak congestion occurs 07:30–09:30 and 17:00–20:00 on Sheikh Zayed Road and airport corridors."
        action = "Hold DXB dispatch buffers at 2.5–3h from Downtown/DIFC and 3–3.5h from Palm Jumeirah/JBR; standard RTA paid parking is active."

    return {
        "id": "dxb-airport-buffer",
        "category": "transit",
        "categoryLabel": "Movement & Transfers",
        "badge": badge,
        "badgeTone": tone,
        "title": "DXB / DWC Airport Dispatch Buffers & RTA Parking",
        "chips": ["3h Downtown / DIFC", "3.5h Palm / JBR", "Metro T1 & T3"],
        "guestImpact": impact,
        "deskAction": action,
        "description": f"Guest Impact: {impact} Desk Action: {action}",
    }


def _dedup_append(target: list[dict[str, Any]], card: dict[str, Any], *, fuzzy: bool = True) -> bool:
    for existing in target:
        if existing.get("id") == card.get("id"):
            return False
        if fuzzy and is_similar_advisory(
            existing.get("title", ""),
            existing.get("description", ""),
            card.get("title", ""),
            card.get("description", ""),
        ):
            return False
    target.append(card)
    return True


def _michelin_day_guidance(today: dt.date) -> dict[str, str]:
    """Return accurate day-of-week Michelin dark-day operational guidance for Dubai concierge desks."""
    wd = today.weekday()  # 0=Mon, 1=Tue, ..., 6=Sun
    if wd == 0:  # Monday
        return {
            "summary": (
                "Priority Dining Access (Monday): FZN (3★), Birch (1★), KIGO (1★), and Ossiano are closed Mondays—"
                "steer tonight's VIP tables to 2★ Orfali Bros (open Mon, closed Tue), 22-seat ISHQ (Raffles), or Kima Izakaya (DIFC)."
            ),
            "pitch": (
                "With FZN (3★), Birch (1★), KIGO (1★), and Ossiano dark on Mondays, proactively steer VIP culinary requests "
                "to newly promoted 2★ Orfali Bros (open Mondays; allow +15m Al Wasl buffer) or Chef Nimish Bhatia's 22-seat ISHQ tasting room at Raffles Dubai."
            ),
            "watch_chip": "Closed Today: FZN / Birch / KIGO",
            "pitch_title": "2★ Orfali Bros or 22-Seat ISHQ (Raffles) — Monday VIP Pivot",
            "pitch_chip": "Open Mondays",
        }
    if wd == 1:  # Tuesday
        return {
            "summary": (
                "Priority Dining Access (Tuesday): 2★ Orfali Bros and 1★ KIGO are closed Tuesdays—"
                "FZN (3★), 1★ Birch (DIFC), and Ossiano reopen tonight; leverage early concierge waitlist access."
            ),
            "pitch": (
                "With 2★ Orfali Bros and 1★ KIGO closed Tuesdays, capitalize on tonight's reopening of 3★ FZN by Björn Frantzén, "
                "1★ Birch (Limestone House, DIFC), and Ossiano (Atlantis, The Palm), or pitch 22-seat ISHQ at Raffles Dubai."
            ),
            "watch_chip": "Closed Today: Orfali / KIGO",
            "pitch_title": "1★ Birch (DIFC), Ossiano & 22-Seat ISHQ — Tuesday VIP Access",
            "pitch_chip": "Reopen Tuesdays",
        }
    if wd == 6:  # Sunday
        return {
            "summary": (
                "Priority Dining Access (Sunday): FZN (3★) and Ossiano are closed Sundays—"
                "pitch 2★ Orfali Bros (lunch & dinner), 1★ Birch (DIFC), 1★ KIGO (Gate Village 9), or 22-seat ISHQ (Raffles)."
            ),
            "pitch": (
                "With 3★ FZN and Ossiano dark on Sundays, steer fine-dining requests to 2★ Orfali Bros (open Sunday lunch & dinner), "
                "1★ Birch (DIFC), 1★ KIGO (Gate Village 9), or Chef Nimish Bhatia's 22-seat ISHQ at Raffles Dubai."
            ),
            "watch_chip": "Closed Today: FZN / Ossiano",
            "pitch_title": "2★ Orfali Bros, 1★ Birch & 1★ KIGO — Sunday VIP Access",
            "pitch_chip": "Open Sundays",
        }
    day_name = today.strftime("%A")
    return {
        "summary": (
            f"Priority Dining Access ({day_name}): Full 2026 Michelin slate open tonight (3★ FZN & Trèsind Studio, "
            f"2★ Orfali Bros, 1★ Birch & KIGO, Ossiano)—confirm waitlists early and pitch 22-seat ISHQ (Raffles) or Kima Izakaya (DIFC)."
        ),
        "pitch": (
            f"All flagship 2026 Michelin rooms operate tonight ({day_name}): confirm waitlists early for 3★ FZN, 3★ Trèsind Studio, "
            f"2★ Orfali Bros, 1★ Birch, and 1★ KIGO, and keep 22-seat ISHQ (Raffles) and Ossiano ready for high-value requests."
        ),
        "watch_chip": "Full Michelin Slate Open",
        "pitch_title": "Full Michelin Slate & 22-Seat ISHQ — Priority VIP Tables",
        "pitch_chip": f"Open {day_name}s",
    }


def _strip_curated_fields(item: dict[str, Any], today: dt.date | None = None) -> dict[str, Any]:
    ref_day = today or now_gst().date()
    wd = ref_day.weekday()  # 0=Mon, 1=Tue, ..., 6=Sun
    michelin = _michelin_day_guidance(ref_day)
    raw_title = str(item["title"])
    raw_desc = str(item["description"]).replace("{michelin_today_pitch}", michelin["pitch"])
    chips = [safe_plain_text(str(c)) for c in (item.get("chips") or [])[:3]]

    raw_badge = str(item["badge"])
    raw_tone = str(item.get("badgeTone", "neutral"))
    raw_booking = str(item.get("bookingPrompt") or "")

    if item.get("id") == "dining-michelin-chef-watch":
        chips = ["3★ FZN & Trèsind", "2★ Orfali Bros", michelin["watch_chip"]]
    elif item.get("id") == "pick-michelin-flagship-table":
        raw_title = michelin["pitch_title"]
        chips = [michelin["pitch_chip"], "ISHQ AED 799 Tasting", "Dark-Day Checked"]
    elif item.get("id") == "fzn-michelin-reopens":
        if wd == 1:  # Tuesday
            raw_badge, raw_tone = "Reopens Tonight • Tue–Sat", "emerald"
            raw_title = "FZN by Björn Frantzén (3★ MICHELIN) — Reopens Tonight"
            raw_desc = (
                "Dubai's 27-seat three-MICHELIN-star Nordic-Asian tasting destination resumes service tonight "
                "(Tue–Sat from 19:00; closed Sun–Mon). Smart Elegant attire with long trousers is mandatory; "
                "request concierge waitlist support early."
            )
        elif wd in (2, 3, 4, 5):  # Wed–Sat
            raw_badge, raw_tone = "Open Tonight • Tue–Sat", "emerald"
            raw_title = "FZN by Björn Frantzén (3★ MICHELIN) — 27-Seat Tasting"
            raw_desc = (
                "Dubai's 27-seat three-MICHELIN-star Nordic-Asian tasting destination is open tonight "
                "(Tue–Sat from 19:00; closed Sun–Mon). Smart Elegant attire with long trousers is mandatory; "
                "advance concierge reservations or waitlist outreach are essential."
            )
        else:  # Sun–Mon (Closed)
            raw_badge, raw_tone = "Closed Today • Reopens Tue", "amber"
            raw_title = "FZN by Björn Frantzén (3★ MICHELIN) — Book Ahead for Tue–Sat"
            raw_desc = (
                "Dubai's 27-seat three-MICHELIN-star Nordic-Asian tasting destination is closed Sundays and Mondays "
                "and reopens Tuesday at 19:00. Ask our concierge desk to arrange Tue–Sat reservations or equivalent "
                "tonight-open Michelin tables."
            )
    elif item.get("id") == "ossiano-underwater-reopens":
        if wd == 1:  # Tuesday
            raw_badge, raw_tone = "Reopens Tonight • Tue–Sat", "emerald"
            raw_title = "Ossiano Underwater Tasting — Chef Rémy Marquignon"
            raw_desc = (
                "Underwater fine dining beneath the Ambassador Lagoon resumes service tonight "
                "(Tue–Sat 18:00–23:00; closed Sun–Mon). Features the seasonal tasting menu at AED 1,350 per guest "
                "(beverage pairing from AED 850; minimum age 10+)."
            )
        elif wd in (2, 3, 4, 5):  # Wed–Sat
            raw_badge, raw_tone = "Open Tonight • Tue–Sat", "emerald"
            raw_title = "Ossiano Underwater Tasting — Chef Rémy Marquignon"
            raw_desc = (
                "Underwater fine dining beneath the Ambassador Lagoon is open tonight "
                "(Tue–Sat 18:00–23:00; closed Sun–Mon). Features the seasonal tasting menu at AED 1,350 per guest "
                "(beverage pairing from AED 850; minimum age 10+)."
            )
        else:  # Sun–Mon (Closed)
            raw_badge, raw_tone = "Closed Today • Reopens Tue", "amber"
            raw_title = "Ossiano Underwater Tasting — Book Ahead for Tue–Sat"
            raw_desc = (
                "Ossiano at Atlantis, The Palm is closed Sundays and Mondays and reopens Tuesday at 18:00. "
                "Reserve aquarium-side seating in advance for the AED 1,350 seasonal tasting menu (ages 10+)."
            )
    elif item.get("id") == "tuesday-michelin-dark-day":
        if wd == 0:  # Monday
            raw_badge, raw_tone = "Closed Mondays", "amber"
            raw_title = "Monday Michelin Dark-Day Alert: FZN (3★), Birch (1★) & KIGO (1★)"
            chips = ["Palm & DIFC", "Reopen Tue 17:00 / 19:00", "Peers: Orfali Bros (2★) / Kima"]
            raw_desc = (
                "3-star FZN by Björn Frantzén, 1-star Birch, 1-star KIGO, and Ossiano are closed today (Mondays). "
                "For equivalent tonight-open luxury tables, pivot guests to 2-star Orfali Bros (Wasl 51, 17:45–23:30) or Kima Izakaya (DIFC, 12:00–00:00)."
            )
            raw_booking = "Hello Concierge (+971 4 314 9511), since FZN, Birch, and KIGO are closed today, could you please book an equivalent table at Orfali Bros or Kima Izakaya for tonight?"
        elif wd == 6:  # Sunday
            raw_badge, raw_tone = "Closed Sundays", "amber"
            raw_title = "Sunday Michelin Dark-Day Alert: FZN (3★) & Ossiano"
            chips = ["Atlantis, The Palm", "Reopen Tue 18:00 / 19:00", "Peers: Orfali (2★) / Birch (1★)"]
            raw_desc = (
                "3-star FZN by Björn Frantzén and Ossiano at Atlantis, The Palm are closed today (Sundays). "
                "Steer fine-dining guests to 2-star Orfali Bros (Wasl 51, 13:30–16:00 & 17:45–23:30), 1-star Birch (DIFC), or 1-star KIGO (Gate Village 9, 18:00–00:00)."
            )
            raw_booking = "Hello Concierge (+971 4 314 9511), since FZN and Ossiano are closed today, could you please reserve an equivalent table at Orfali Bros, Birch, or KIGO for tonight?"
        elif wd in (2, 3, 4, 5):  # Wed-Sat
            raw_badge, raw_tone = "Full Slate Open", "emerald"
            raw_title = "MICHELIN 2026 Full Starred Slate Open Tonight"
            chips = ["DIFC, Wasl 51 & Palm", "2★ Orfali / 1★ Birch & KIGO", "Book 1–4 Weeks Ahead"]
            raw_desc = (
                "All flagship 2026 MICHELIN rooms operate tonight: 2-star Orfali Bros (Wasl 51, 17:45–23:30), "
                "new 1-star Birch (Limestone House, DIFC, 17:00–00:00), and new 1-star KIGO (Gate Village 9, DIFC, 18:00–00:00). Confirm waitlists early."
            )
            raw_booking = "Hello Concierge (+971 4 314 9511), could you please check tonight's availability at Orfali Bros, Birch, or KIGO in DIFC?"

    card: dict[str, Any] = {
        "id": str(item["id"]),
        "category": str(item["category"]),
        "categoryLabel": str(item["categoryLabel"]),
        "badge": safe_plain_text(raw_badge),
        "badgeTone": raw_tone,
        "title": safe_plain_text(raw_title),
        "chips": chips,
        "description": safe_plain_text(raw_desc),
    }
    if item.get("endDate"):
        card["endDate"] = str(item["endDate"]).strip()
    if item.get("eventDate"):
        card["eventDate"] = str(item["eventDate"]).strip()
    if item.get("guestImpact"):
        card["guestImpact"] = safe_plain_text(str(item["guestImpact"]))
    if item.get("deskAction"):
        card["deskAction"] = safe_plain_text(str(item["deskAction"]))
    if raw_booking:
        card["bookingPrompt"] = safe_plain_text(raw_booking)[:300]
    raw_img = str(item.get("imageUrl") or "").strip()
    if raw_img and (raw_img.startswith("/images/") or raw_img.lower().startswith("https://")):
        card["imageUrl"] = raw_img[:512]
        if item.get("imageAlt"):
            card["imageAlt"] = safe_plain_text(str(item["imageAlt"]))[:160]
    return card


def _enrich_transit_card(card: dict[str, Any]) -> dict[str, Any]:
    """Ensure live transit cards also expose Guest Impact & Desk Action fields."""
    if card.get("category") != "transit":
        return card
    if not card.get("guestImpact"):
        card["guestImpact"] = card.get("description", "")
    if not card.get("deskAction"):
        if "weather" in str(card.get("id") or ""):
            if card.get("badgeTone") == "amber":
                card["deskAction"] = (
                    "Reconfirm yacht, desert, and outdoor terrace plans early and allow extra highway buffer."
                )
            else:
                card["deskAction"] = (
                    "Ideal outdoor conditions for beach clubs, desert evenings, and terrace dining."
                )
        else:
            card["deskAction"] = (
                "Brief chauffeurs prior to dispatch, monitor RTA S'hail live routing, and add +15 min buffer where affected."
            )
    return card


def _build_executive_summary(
    *,
    today: dt.date,
    curated: dict[str, Any],
    urgent_banner: dict[str, Any],
    transit_cards: list[dict[str, Any]],
    dining_cards: list[dict[str, Any]],
    lifestyle_cards: list[dict[str, Any]],
    picks_cards: list[dict[str, Any]],
) -> list[str]:
    """Return Top 5 shift-handover executive takeaways (date-gated override or auto-synthesized)."""
    michelin = _michelin_day_guidance(today)
    for ov in curated.get("executiveSummaryOverrides") or []:
        if _is_in_window(ov, today):
            bullets = [
                safe_plain_text(str(b).replace("{michelin_today_summary}", michelin["summary"]))[:280]
                for b in (ov.get("bullets") or [])
                if safe_plain_text(str(b))
            ]
            if bullets:
                return bullets[:5]

    bullets: list[str] = []
    if urgent_banner.get("active"):
        bullets.append(
            safe_plain_text(f"Transfer Alert: {urgent_banner['headline']} — {urgent_banner.get('detourAdvice', '')}")[:260]
        )
    elif transit_cards:
        t0 = transit_cards[0]
        bullets.append(safe_plain_text(f"Movement Advisory: {t0['title']} — {t0.get('deskAction', t0['description'])}")[:260])

    for t in transit_cards:
        if "weather" in t["id"] or "fog" in t["id"]:
            bullets.append(safe_plain_text(f"Weather & Marine: {t['title']} — {t.get('deskAction', t['description'])}")[:260])
            break

    if dining_cards:
        d0 = dining_cards[0]
        bullets.append(safe_plain_text(f"Priority Dining ({d0['badge']}): {d0['title']}")[:260])
    if len(dining_cards) > 1:
        d1 = dining_cards[1]
        bullets.append(safe_plain_text(f"Dining Watch ({d1['badge']}): {d1['title']}")[:260])
    if lifestyle_cards:
        l0 = lifestyle_cards[0]
        bullets.append(safe_plain_text(f"Culture & VIP Access: {l0['title']}")[:260])
    elif picks_cards:
        p0 = picks_cards[0]
        bullets.append(safe_plain_text(f"Top Desk Pitch: {p0['title']}")[:260])

    return bullets[:5]


def compile_briefing(
    *,
    gst_now: dt.datetime,
    baseline: dict[str, Any],
    curated: dict[str, Any],
    reports: list[SourceReport],
    sync_duration_ms: int = 0,
    trigger_source: str = "",
) -> dict[str, Any]:
    """Compile all 5 Protocol sections + evergreen rules into final worker JSON."""
    today = gst_now.date()
    all_candidates: list[AdvisoryCandidate] = []
    for rep in reports:
        all_candidates.extend(rep.candidates)

    all_candidates.sort(
        key=lambda c: (c.score, c.pub_date.toordinal() if c.pub_date else 0),
        reverse=True,
    )

    # 1. Urgent Banner (live severe weather/disruption > active curated banner > inactive)
    urgent_banner: dict[str, Any] = {"active": False}
    live_urgent = [c for c in all_candidates if c.is_urgent_banner]
    if live_urgent:
        top_u = live_urgent[0]
        urgent_banner = {
            "active": True,
            "label": safe_plain_text(top_u.urgent_label or "Movement & Transfer Alert"),
            "headline": safe_plain_text(top_u.title),
            "summary": safe_plain_text(top_u.description),
            "detourAdvice": safe_plain_text(
                top_u.urgent_detour
                or "Desk Action: Brief chauffeurs prior to dispatch and allow +15–20 min transfer buffer."
            ),
        }
    else:
        for b in curated.get("urgentBanners") or []:
            if _is_in_window(b, today):
                urgent_banner = {
                    "active": True,
                    "label": safe_plain_text(b.get("label", "Movement & Transfer Alert")),
                    "headline": safe_plain_text(b.get("headline", "")),
                    "summary": safe_plain_text(b.get("summary", "")),
                    "detourAdvice": safe_plain_text(b.get("detourAdvice", "")),
                }
                if b.get("endDate"):
                    urgent_banner["endDate"] = str(b["endDate"]).strip()
                break

    # 2. Section 2 — Guest Movement & Transfer Advisory (transit)
    transit_cards: list[dict[str, Any]] = []
    weather_candidates = [c for c in all_candidates if c.id == "dubai-daily-weather"]
    live_transit = [c for c in all_candidates if c.category == "transit" and c.id != "dubai-daily-weather"]

    for item in curated.get("activeAdvisories") or []:
        if item.get("category") == "transit" and _is_in_window(item, today):
            if len(transit_cards) < MAX_TRANSIT_CARDS:
                _dedup_append(transit_cards, _strip_curated_fields(item, today), fuzzy=False)

    has_weather_card = any(
        k in c.get("id", "") for c in transit_cards for k in ("weather", "fog", "ncm", "rain")
    )
    if weather_candidates and not has_weather_card and len(transit_cards) < MAX_TRANSIT_CARDS:
        _dedup_append(transit_cards, _enrich_transit_card(weather_candidates[0].to_card()))

    for cand in live_transit:
        if len(transit_cards) >= MAX_TRANSIT_CARDS:
            break
        card = cand.to_card()
        card["categoryLabel"] = "Movement & Transfers"
        _dedup_append(transit_cards, _enrich_transit_card(card))

    has_airport_card = any("dxb" in c.get("id", "") or "airport" in c.get("id", "") for c in transit_cards)
    if not has_airport_card:
        _dedup_append(transit_cards, _build_airport_card(today, bool(urgent_banner.get("active"))))

    # 3. Section 3 — Dining & Culinary Intelligence (dining)
    dining_cards: list[dict[str, Any]] = []
    live_dining = [c for c in all_candidates if c.category == "dining"]
    for item in curated.get("activeAdvisories") or []:
        if item.get("category") == "dining" and _is_in_window(item, today):
            if len(dining_cards) < MAX_DINING_CARDS:
                _dedup_append(dining_cards, _strip_curated_fields(item, today), fuzzy=False)
    for cand in live_dining:
        if len(dining_cards) >= MAX_DINING_CARDS:
            break
        _dedup_append(dining_cards, cand.to_card())

    # 4. Section 4 — Luxury Lifestyle, Culture & VIP Access (lifestyle)
    lifestyle_cards: list[dict[str, Any]] = []
    live_lifestyle = [c for c in all_candidates if c.category == "lifestyle"]
    for item in curated.get("activeAdvisories") or []:
        if item.get("category") == "lifestyle" and _is_in_window(item, today):
            if len(lifestyle_cards) < MAX_LIFESTYLE_CARDS:
                _dedup_append(lifestyle_cards, _strip_curated_fields(item, today), fuzzy=False)
    for cand in live_lifestyle:
        if len(lifestyle_cards) >= MAX_LIFESTYLE_CARDS:
            break
        _dedup_append(lifestyle_cards, cand.to_card())

    # 5. Section 5 — Proactive Desk Recommendations (picks)
    picks_cards: list[dict[str, Any]] = []
    for item in curated.get("activeAdvisories") or []:
        if item.get("category") == "picks" and _is_in_window(item, today):
            if len(picks_cards) < MAX_PICKS_CARDS:
                _dedup_append(picks_cards, _strip_curated_fields(item, today), fuzzy=False)

    # 6. Evergreen Desk Rules (compliance)
    compliance_cards = [_strip_curated_fields(c, today) for c in (curated.get("evergreenCompliance") or [])]
    if not compliance_cards:
        compliance_cards = [
            a for a in (baseline.get("advisories") or []) if isinstance(a, dict) and a.get("category") == "compliance"
        ]

    # 7. Section 1 — Executive Desk Summary (Top 5 Shift-Handover Takeaways)
    executive_summary = _build_executive_summary(
        today=today,
        curated=curated,
        urgent_banner=urgent_banner,
        transit_cards=transit_cards,
        dining_cards=dining_cards,
        lifestyle_cards=lifestyle_cards,
        picks_cards=picks_cards,
    )

    base_meta = baseline.get("meta") if isinstance(baseline.get("meta"), dict) else {}
    def_meta = curated.get("defaultMeta") if isinstance(curated.get("defaultMeta"), dict) else {}
    sources_ok = sum(1 for r in reports if r.ok)
    degraded_sources = [r.source for r in reports if not r.ok]

    expires_gst = gst_now + dt.timedelta(hours=24)
    meta = {
        "dateDisplay": format_dubai_date(gst_now),
        "statusPill": f"Verified {format_dubai_time(gst_now)} GST",
        "conciergePhone": base_meta.get("conciergePhone") or def_meta.get("conciergePhone", "+97143149511"),
        "conciergePhoneDisplay": base_meta.get("conciergePhoneDisplay") or def_meta.get("conciergePhoneDisplay", "+971 4 314 9511"),
        "whatsappNumber": base_meta.get("whatsappNumber") or def_meta.get("whatsappNumber", "97143149511"),
        "urgentBanner": urgent_banner,
        "executiveSummary": executive_summary,
        "generatedAt": gst_now.isoformat(timespec="seconds"),
        "updatedAt": gst_now.astimezone(dt.timezone.utc).isoformat(timespec="seconds"),
        "expiresAt": expires_gst.astimezone(dt.timezone.utc).isoformat(timespec="seconds"),
        "ttlSeconds": 86400,
        "sourcesOk": f"{sources_ok}/{len(reports)}",
        "syncMeta": {
            "sourcesOk": sources_ok,
            "sourcesTotal": len(reports),
            "degradedSources": degraded_sources,
            "durationMs": max(0, int(sync_duration_ms)),
            "triggerSource": normalize_trigger_name(
                trigger_source or os.environ.get("TRIGGER_SOURCE") or os.environ.get("GITHUB_EVENT_NAME") or "cli_invoked"
            ),
        },
    }

    advisories = transit_cards + dining_cards + lifestyle_cards + picks_cards + compliance_cards
    payload = {"meta": meta, "advisories": advisories}
    payload["meta"]["syncMeta"]["contentHash"] = compute_payload_hash(payload)
    return payload


def validate_payload(payload: dict[str, Any]) -> None:
    if not isinstance(payload, dict):
        raise ValueError("Payload must be a JSON object")
    meta = payload.get("meta")
    advisories = payload.get("advisories")
    if not isinstance(meta, dict) or not meta.get("dateDisplay"):
        raise ValueError("Payload missing valid meta.dateDisplay")
    if not isinstance(advisories, list) or len(advisories) < 4:
        raise ValueError("Expected at least 4 advisories")
    required = ("id", "category", "categoryLabel", "badge", "badgeTone", "title", "chips", "description")
    for idx, card in enumerate(advisories):
        for key in required:
            if key not in card:
                raise ValueError(f"Advisory #{idx} missing required field '{key}'")
        if not isinstance(card["chips"], list):
            raise ValueError(f"Advisory #{idx} 'chips' must be a list")


def _is_baseline_fresh_for_today(baseline: dict[str, Any], today: dt.date) -> bool:
    """Return True if the live KV baseline already contains a non-empty briefing updated today (GST)."""
    if not isinstance(baseline, dict):
        return False
    meta = baseline.get("meta")
    advisories = baseline.get("advisories")
    if not isinstance(meta, dict) or not isinstance(advisories, list) or len(advisories) < 4:
        return False
    if meta.get("emptyFallback"):
        return False
    updated_raw = str(meta.get("updatedAt") or "").strip()
    if not updated_raw:
        return False
    try:
        updated_dt = dt.datetime.fromisoformat(updated_raw.replace("Z", "+00:00"))
        if updated_dt.tzinfo is None:
            updated_dt = updated_dt.replace(tzinfo=dt.timezone.utc)
        gst_tz = dt.timezone(dt.timedelta(hours=4))
        return updated_dt.astimezone(gst_tz).date() == today
    except ValueError:
        return False


def _verify_live_publish(read_url: str, today: dt.date) -> tuple[bool, str]:
    """Verify the live Worker read endpoint immediately after publish."""
    try:
        live = fetch_json(read_url, timeout=15, retries=1)
        if not isinstance(live, dict):
            return False, "Live response is not a JSON object"
        meta = live.get("meta") or {}
        advisories = live.get("advisories") or []
        if meta.get("emptyFallback") or not isinstance(advisories, list) or len(advisories) == 0:
            return False, "Live endpoint returned empty fallback after publish"
        live_iso = str(meta.get("dubaiDateIso") or "")
        if live_iso and live_iso != today.isoformat():
            return False, f"Live dubaiDateIso mismatch: got {live_iso}, expected {today.isoformat()}"
        return True, f"verified {len(advisories)} live cards (hash={meta.get('contentHash', 'n/a')})"
    except Exception as exc:
        return False, f"Read-back probe error: {type(exc).__name__}: {exc}"


def _prewarm_single_language(prewarm_url: str, token: str, lang: str) -> tuple[bool, str]:
    try:
        status, body = post_json(
            prewarm_url,
            {"languages": [lang]},
            headers={"Authorization": f"Bearer {token}"},
            timeout=55,
            retries=1,
        )
        if 200 <= status < 300:
            try:
                parsed = json.loads(body)
                info = (parsed.get("results") or {}).get(lang) or {}
                cs = info.get("cacheStatus", "ok")
                err = info.get("error")
                dur = info.get("durationMs")
                meta = f" ({dur}ms)" if dur is not None else ""
                if err:
                    return False, f"{lang}={cs}{meta} [{str(err)[:100]}]"
                return cs != "fallback-error", f"{lang}={cs}{meta}"
            except Exception:
                return True, f"{lang}=HTTP {status}"
        return False, f"{lang}=HTTP {status}: {body[:100]}"
    except Exception as exc:
        return False, f"{lang}={type(exc).__name__}: {exc}"


def _prewarm_translations(
    prewarm_url: str,
    token: str,
    languages: tuple[str, ...] = DEFAULT_PREWARM_LANGUAGES,
) -> tuple[bool, str]:
    """Best-effort post-publish warming of Worker KV translation caches."""
    if not prewarm_url or not languages:
        return True, "skipped"
    if len(languages) == 1:
        return _prewarm_single_language(prewarm_url, token, languages[0])
    from concurrent.futures import ThreadPoolExecutor

    results: list[tuple[bool, str]] = []
    with ThreadPoolExecutor(max_workers=min(2, len(languages))) as pool:
        futures = [pool.submit(_prewarm_single_language, prewarm_url, token, lang) for lang in languages]
        for fut in futures:
            results.append(fut.result())
    all_ok = all(ok for ok, _ in results)
    return all_ok, ", ".join(note for _, note in results)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Dubai Concierge Intelligence Daily Operational Briefing Sync")
    parser.add_argument("--read-url", default=os.environ.get("ADVISORIES_READ_URL", DEFAULT_READ_URL))
    parser.add_argument("--publish-url", default=os.environ.get("ADVISORIES_PUBLISH_URL", DEFAULT_PUBLISH_URL))
    parser.add_argument("--prewarm-url", default=os.environ.get("ADVISORIES_PREWARM_URL", DEFAULT_PREWARM_URL))
    parser.add_argument("--curated-file", default=str(DEFAULT_CURATED_PATH))
    parser.add_argument("--dry-run", action="store_true", default=_env_bool("DRY_RUN", False))
    parser.add_argument("--skip-if-fresh", action="store_true", default=_env_bool("SKIP_IF_FRESH", False))
    parser.add_argument("--force-publish", action="store_true", default=_env_bool("FORCE_PUBLISH", False))
    parser.add_argument("--no-prewarm", action="store_true", default=not _env_bool("PREWARM_LANGUAGES", True))
    parser.add_argument("--output-json", default="")
    parser.add_argument("--date", default="", help="Optional YYYY-MM-DD GST date override for dry-run testing")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    gst_now = now_gst()
    if args.date:
        override = parse_iso_date(args.date)
        if not override:
            print(f"Error: invalid --date '{args.date}' (expected YYYY-MM-DD)", file=sys.stderr)
            return 2
        gst_now = gst_now.replace(year=override.year, month=override.month, day=override.day)
    today = gst_now.date()

    print(f"=== Dubai Concierge Desk Operational Briefing ({format_dubai_date(gst_now)} {format_dubai_time(gst_now)} GST) ===")

    baseline = _fetch_baseline(args.read_url)
    if args.skip_if_fresh and not args.force_publish and _is_baseline_fresh_for_today(baseline, today):
        updated_at = baseline.get("meta", {}).get("updatedAt", "today")
        msg = f"Live briefing already synced for {today.isoformat()} (updatedAt={updated_at}) — skipping redundant backup run."
        print(msg)
        _write_step_summary(f"## Backup Schedule Skipped\n\n- {msg}")
        return 0
    curated = _load_curated(Path(args.curated_file))

    monitors = [
        ("Open-Meteo Weather", lambda: fetch_dubai_weather(today)),
        ("RTA Newsroom", lambda: fetch_rta_news(today)),
        ("Dubai Media Office", lambda: fetch_mediaoffice_news(today)),
        ("Khaleej Times UAE", lambda: fetch_khaleej_times_uae(today)),
        ("What's On Dubai", lambda: fetch_whatson_dubai(today)),
        ("Time Out Dubai", lambda: fetch_timeout_dubai(today)),
    ]

    def _timed_run(fn: Any) -> SourceReport:
        t0 = time.monotonic()
        rep = fn()
        rep.duration_ms = int((time.monotonic() - t0) * 1000)
        return rep

    sync_started = time.monotonic()
    reports: list[SourceReport] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(monitors)) as pool:
        future_map = {pool.submit(_timed_run, fn): name for name, fn in monitors}
        for fut in concurrent.futures.as_completed(future_map):
            name = future_map[fut]
            try:
                rep = fut.result()
            except Exception as exc:
                rep = SourceReport(source=name, url="", ok=False, error=f"{type(exc).__name__}: {exc}")
            reports.append(rep)
    sync_duration_ms = int((time.monotonic() - sync_started) * 1000)

    order = [m[0] for m in monitors]
    reports.sort(key=lambda r: next((i for i, n in enumerate(order) if n.split()[0].lower() in r.source.lower()), 99))

    print(f"\nVetted Source Health ({sync_duration_ms} ms total):")
    for r in reports:
        status_icon = "OK " if r.ok else "ERR"
        print(f"  [{status_icon}] {r.source:25s} ({r.duration_ms:4d}ms) | {r.note if r.ok else r.error}")

    payload = compile_briefing(
        gst_now=gst_now,
        baseline=baseline,
        curated=curated,
        reports=reports,
        sync_duration_ms=sync_duration_ms,
    )
    validate_payload(payload)

    if args.output_json:
        out_path = Path(args.output_json)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
        print(f"\nWrote compiled briefing JSON to {out_path}")

    print(f"\nCompiled Briefing: {payload['meta']['dateDisplay']} ({payload['meta']['statusPill']})")
    print(f"Executive Desk Summary ({len(payload['meta']['executiveSummary'])} takeaways):")
    for idx, bullet in enumerate(payload["meta"]["executiveSummary"], 1):
        print(f"  {idx}. {bullet}")
    print(f"\nBriefing Cards ({len(payload['advisories'])}):")
    for card in payload["advisories"]:
        print(f"  - [{card['category']:10s}] ({card['badge']}) {card['title']}")

    ub = payload["meta"].get("urgentBanner") or {}
    summary_lines = [
        f"## Dubai Concierge Desk: Daily Operational Briefing — {payload['meta']['dateDisplay']}",
        "",
        f"- **Status**: `{payload['meta']['statusPill']}`",
        f"- **Briefing Cards**: `{len(payload['advisories'])}` across 5 Protocol sections + Desk Rules",
        f"- **Vetted Sources Healthy**: `{payload['meta']['sourcesOk']}` ({sync_duration_ms} ms)",
        f"- **Urgent Banner**: `{ub.get('headline') if ub.get('active') else 'None active'}`",
        "",
        "### 1. Executive Desk Summary (Top 5 Takeaways)",
    ]
    for bullet in payload["meta"]["executiveSummary"]:
        summary_lines.append(f"- {bullet}")

    summary_lines.extend(["", "### Vetted Source Health", "| Source | Status | Latency | Details |", "|---|---|---|---|"])
    for r in reports:
        summary_lines.append(f"| {r.source} | {'OK' if r.ok else 'ERROR'} | {r.duration_ms} ms | {r.note if r.ok else r.error} |")

    summary_lines.extend(["", "### Published Briefing Cards", "| Section | Badge | Title |", "|---|---|---|"])
    for card in payload["advisories"]:
        summary_lines.append(f"| {card['categoryLabel']} | {card['badge']} | {card['title']} |")

    if args.dry_run:
        print("\nDRY RUN enabled — skipping POST to /api/advisories.")
        summary_lines.extend(["", "**Publish Status**: Dry run (skipped POST)"])
        _write_step_summary("\n".join(summary_lines))
        return 0

    token = (os.environ.get("CONCIERGE_TOKEN") or "").strip()
    if not token:
        msg = "Error: CONCIERGE_TOKEN environment variable is required to POST to /api/advisories (or use --dry-run)."
        print(msg, file=sys.stderr)
        summary_lines.extend(["", f"**Publish Status**: Failed — `{msg}`"])
        _write_step_summary("\n".join(summary_lines))
        return 1

    print(f"\nPOSTing {len(payload['advisories'])} cards to {args.publish_url} ...")
    status, resp_body = post_json(
        args.publish_url,
        payload,
        headers={"Authorization": f"Bearer {token}"},
        timeout=25,
        retries=2,
    )
    print(f"Publish response: HTTP {status} — {resp_body[:300]}")

    if status < 200 or status >= 300:
        summary_lines.extend(["", f"**Publish Status**: FAILED (`HTTP {status}`)"])
        _write_step_summary("\n".join(summary_lines))
        return 1

    verify_ok, verify_note = _verify_live_publish(args.read_url, today)
    print(f"Post-publish read-back verification: {'OK' if verify_ok else 'WARN'} — {verify_note}")
    summary_lines.append("")
    summary_lines.append(f"**Publish Status**: Published live (`HTTP {status}`) — {verify_note}")

    if not args.no_prewarm and args.prewarm_url:
        pw_ok, pw_note = _prewarm_translations(args.prewarm_url, token)
        print(f"Translation cache pre-warm: {'OK' if pw_ok else 'WARN'} — {pw_note}")
        summary_lines.append(f"**Translation Pre-Warm**: `{pw_note}`")

    _write_step_summary("\n".join(summary_lines))
    return 0 if verify_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
