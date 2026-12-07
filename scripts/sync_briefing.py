#!/usr/bin/env python3
"""Daily Dubai Concierge Briefing zero-dependency live scraper & publisher.

Scrapes 7 live zero-dependency Dubai sources concurrently:
  - Open-Meteo Dubai Weather API (daily high/low, wind gusts, rain, UV & attire)
  - RTA Official Newsroom (rta.ae — road improvements, traffic, Metro/marine)
  - Government of Dubai Media Office (mediaoffice.ae — civic & major event alerts)
  - Khaleej Times UAE RSS (khaleejtimes.com — breaking Dubai transit/festival alerts)
  - What's On Dubai RSS (whatson.ae — weekly highlights & restaurant openings)
  - Time Out Dubai WP-JSON API (timeoutdubai.com — dining & city guides)
  - Secret Dubai RSS (secretdubai.co — pop-ups, markets & food halls)

Merges live findings with date-gated active advisories and evergreen concierge
compliance rules, then POSTs the compiled briefing JSON to:
  https://dubai-guest-guide.stharanga89.workers.dev/api/advisories
using Authorization: Bearer $CONCIERGE_TOKEN.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import os
import sys
from pathlib import Path
from typing import Any

# Allow running as `python3 scripts/sync_briefing.py` from repo root or scripts/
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
    fetch_secret_dubai,
    fetch_timeout_dubai,
    fetch_whatson_dubai,
)
from sources.weather import fetch_dubai_weather

DEFAULT_READ_URL = "https://dubai-guest-guide.stharanga89.workers.dev/data/advisories.json"
DEFAULT_PUBLISH_URL = "https://dubai-guest-guide.stharanga89.workers.dev/api/advisories"
DEFAULT_CURATED_PATH = REPO_ROOT / "data" / "curated_advisories.json"

MAX_TRANSIT_CARDS = 7
MAX_DINING_CARDS = 4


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
    is_weekend = today.weekday() in (4, 5, 6)  # Fri–Sun peak travel window
    if has_urgent_traffic:
        badge = "Peak Event Traffic"
        tone = "amber"
        desc = (
            "With major city events and active road works increasing peak-hour congestion, "
            "allow 3 hours pre-flight for DXB from Downtown/DIFC and 3.5 hours from Palm Jumeirah/JBR. "
            "Standard RTA paid parking tariffs remain active across Dubai."
        )
    elif is_weekend:
        badge = "Weekend Travel Peak"
        tone = "neutral"
        desc = (
            "Weekend airport departures are busier between 17:00 and 23:00. Allow 3 hours pre-flight "
            "for DXB from Downtown/DIFC and 3.5 hours from Palm Jumeirah/JBR, or use Dubai Metro Red Line to Terminals 1 & 3."
        )
    else:
        badge = "Daily Transfer Guide"
        tone = "neutral"
        desc = (
            "Allow 2.5–3 hours pre-flight for DXB from Downtown/DIFC and 3–3.5 hours from Palm Jumeirah/JBR "
            "during morning (07:30–09:30) and evening (17:00–20:00) peaks. Standard RTA paid parking tariffs are active."
        )

    return {
        "id": "dxb-airport-buffer",
        "category": "transit",
        "categoryLabel": "Transit & Events",
        "badge": badge,
        "badgeTone": tone,
        "title": "DXB Airport Transfers & RTA Parking Notice",
        "chips": ["3h Downtown / DIFC", "3.5h Palm / JBR", "Metro T1 & T3"],
        "description": desc,
    }


def _dedup_append(
    target: list[dict[str, Any]],
    card: dict[str, Any],
) -> bool:
    for existing in target:
        if existing.get("id") == card.get("id"):
            return False
        if is_similar_advisory(
            existing.get("title", ""),
            existing.get("description", ""),
            card.get("title", ""),
            card.get("description", ""),
        ):
            return False
    target.append(card)
    return True


def _strip_curated_fields(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(item["id"]),
        "category": str(item["category"]),
        "categoryLabel": str(item["categoryLabel"]),
        "badge": safe_plain_text(str(item["badge"])),
        "badgeTone": str(item.get("badgeTone", "neutral")),
        "title": safe_plain_text(str(item["title"])),
        "chips": [safe_plain_text(str(c)) for c in (item.get("chips") or [])[:3]],
        "description": safe_plain_text(str(item["description"])),
    }


def compile_briefing(
    *,
    gst_now: dt.datetime,
    baseline: dict[str, Any],
    curated: dict[str, Any],
    reports: list[SourceReport],
) -> dict[str, Any]:
    """Compile all live source reports, date-gated curated items, and evergreen compliance into final JSON."""
    today = gst_now.date()
    all_candidates: list[AdvisoryCandidate] = []
    for rep in reports:
        all_candidates.extend(rep.candidates)

    # Sort live candidates by descending score, then recency
    all_candidates.sort(
        key=lambda c: (
            c.score,
            c.pub_date.toordinal() if c.pub_date else 0,
        ),
        reverse=True,
    )

    # 1. Select Urgent Banner (live weather/disruption > active curated banner > inactive)
    urgent_banner: dict[str, Any] = {"active": False}
    live_urgent = [c for c in all_candidates if c.is_urgent_banner]
    if live_urgent:
        top_u = live_urgent[0]
        urgent_banner = {
            "active": True,
            "label": safe_plain_text(top_u.urgent_label or "Dubai Live Advisory"),
            "headline": safe_plain_text(top_u.title),
            "summary": safe_plain_text(top_u.description),
            "detourAdvice": safe_plain_text(
                top_u.urgent_detour
                or "Check with the Concierge Desk for current routing and chauffeur timings."
            ),
        }
    else:
        for b in curated.get("urgentBanners") or []:
            if _is_in_window(b, today):
                urgent_banner = {
                    "active": True,
                    "label": safe_plain_text(b.get("label", "RTA Traffic Advisory")),
                    "headline": safe_plain_text(b.get("headline", "")),
                    "summary": safe_plain_text(b.get("summary", "")),
                    "detourAdvice": safe_plain_text(b.get("detourAdvice", "")),
                }
                break

    # 2. Build Transit & Events cards
    transit_cards: list[dict[str, Any]] = []

    weather_candidates = [c for c in all_candidates if c.id == "dubai-daily-weather"]
    live_transit = [c for c in all_candidates if c.category == "transit" and c.id != "dubai-daily-weather"]

    # 2a. Active date-gated curated transit advisories (leaving 1 slot for DXB buffer)
    for item in curated.get("activeAdvisories") or []:
        if item.get("category") == "transit" and _is_in_window(item, today):
            if len(transit_cards) < MAX_TRANSIT_CARDS - 1:
                _dedup_append(transit_cards, _strip_curated_fields(item))

    # 2b. Live Open-Meteo weather card (included whenever no active NCM/weather card is already present)
    has_weather_card = any("weather" in c.get("id", "") or "fog" in c.get("id", "") for c in transit_cards)
    if weather_candidates and not has_weather_card and len(transit_cards) < MAX_TRANSIT_CARDS - 1:
        _dedup_append(transit_cards, weather_candidates[0].to_card())

    # 2c. Top live RTA / Media Office / Khaleej Times / Day-trip cards (leaving 1 slot for DXB buffer)
    for cand in live_transit:
        if len(transit_cards) >= MAX_TRANSIT_CARDS - 1:
            break
        _dedup_append(transit_cards, cand.to_card())

    # 2d. Always append DXB Airport & RTA Parking Transfer Guide
    _dedup_append(transit_cards, _build_airport_card(today, bool(urgent_banner.get("active"))))

    # 3. Build Dining & Highlights cards
    dining_cards: list[dict[str, Any]] = []
    live_dining = [c for c in all_candidates if c.category == "dining"]

    # 3a. Active date-gated curated concierge dining & venue desk highlights
    for item in curated.get("activeAdvisories") or []:
        if item.get("category") == "dining" and _is_in_window(item, today):
            if len(dining_cards) < MAX_DINING_CARDS:
                _dedup_append(dining_cards, _strip_curated_fields(item))

    # 3b. Fill remaining slots with live verified Dubai dining & opening highlights
    for cand in live_dining:
        if len(dining_cards) >= MAX_DINING_CARDS:
            break
        _dedup_append(dining_cards, cand.to_card())

    # 4. Preserve Evergreen Compliance cards from live baseline (fallback to curated defaults)
    baseline_compliance = [
        a for a in (baseline.get("advisories") or []) if isinstance(a, dict) and a.get("category") == "compliance"
    ]
    compliance_cards = (
        baseline_compliance
        if baseline_compliance
        else [_strip_curated_fields(c) for c in (curated.get("evergreenCompliance") or [])]
    )

    # 5. Build Meta (preserving concierge contact info from live baseline)
    base_meta = baseline.get("meta") if isinstance(baseline.get("meta"), dict) else {}
    def_meta = curated.get("defaultMeta") if isinstance(curated.get("defaultMeta"), dict) else {}
    sources_ok = sum(1 for r in reports if r.ok)

    meta = {
        "dateDisplay": format_dubai_date(gst_now),
        "statusPill": f"Verified {format_dubai_time(gst_now)} GST • Live Briefing",
        "conciergePhone": base_meta.get("conciergePhone") or def_meta.get("conciergePhone", "+97143149511"),
        "conciergePhoneDisplay": base_meta.get("conciergePhoneDisplay") or def_meta.get("conciergePhoneDisplay", "+971 4 314 9511"),
        "whatsappNumber": base_meta.get("whatsappNumber") or def_meta.get("whatsappNumber", "97143149511"),
        "urgentBanner": urgent_banner,
        "generatedAt": gst_now.isoformat(timespec="seconds"),
        "sourcesOk": f"{sources_ok}/{len(reports)}",
    }

    advisories = transit_cards + dining_cards + compliance_cards
    return {"meta": meta, "advisories": advisories}


def validate_payload(payload: dict[str, Any]) -> None:
    if not isinstance(payload, dict):
        raise ValueError("Payload must be a JSON object")
    meta = payload.get("meta")
    advisories = payload.get("advisories")
    if not isinstance(meta, dict) or not meta.get("dateDisplay"):
        raise ValueError("Payload missing valid meta.dateDisplay")
    if not isinstance(advisories, list) or len(advisories) < 4:
        raise ValueError(f"Expected at least 4 advisories, got {len(advisories) if isinstance(advisories, list) else 0}")
    required = ("id", "category", "categoryLabel", "badge", "badgeTone", "title", "chips", "description")
    for idx, card in enumerate(advisories):
        for key in required:
            if key not in card:
                raise ValueError(f"Advisory #{idx} missing required field '{key}'")
        if not isinstance(card["chips"], list):
            raise ValueError(f"Advisory #{idx} 'chips' must be a list")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Daily Dubai Concierge Briefing live scraper & publisher")
    parser.add_argument(
        "--read-url",
        default=os.environ.get("ADVISORIES_READ_URL", DEFAULT_READ_URL),
        help="Live GET /data/advisories.json URL used as baseline",
    )
    parser.add_argument(
        "--publish-url",
        default=os.environ.get("ADVISORIES_PUBLISH_URL", DEFAULT_PUBLISH_URL),
        help="Target POST /api/advisories endpoint",
    )
    parser.add_argument(
        "--curated-file",
        default=str(DEFAULT_CURATED_PATH),
        help="Path to date-gated curated_advisories.json",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        default=_env_bool("DRY_RUN", False),
        help="Scrape & compile briefing without POSTing to /api/advisories",
    )
    parser.add_argument(
        "--output-json",
        default="",
        help="Optional file path to write the compiled advisories JSON",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    gst_now = now_gst()
    today = gst_now.date()

    print(f"=== Dubai Concierge Daily Briefing Sync ({format_dubai_date(gst_now)} {format_dubai_time(gst_now)} GST) ===")

    baseline = _fetch_baseline(args.read_url)
    curated = _load_curated(Path(args.curated_file))

    monitors = [
        ("Open-Meteo Weather", lambda: fetch_dubai_weather(today)),
        ("RTA Newsroom", lambda: fetch_rta_news(today)),
        ("Dubai Media Office", lambda: fetch_mediaoffice_news(today)),
        ("Khaleej Times UAE", lambda: fetch_khaleej_times_uae(today)),
        ("What's On Dubai", lambda: fetch_whatson_dubai(today)),
        ("Time Out Dubai", lambda: fetch_timeout_dubai(today)),
        ("Secret Dubai", lambda: fetch_secret_dubai(today)),
    ]

    reports: list[SourceReport] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(monitors)) as pool:
        future_map = {pool.submit(fn): name for name, fn in monitors}
        for fut in concurrent.futures.as_completed(future_map):
            name = future_map[fut]
            try:
                rep = fut.result()
            except Exception as exc:
                rep = SourceReport(source=name, url="", ok=False, error=f"{type(exc).__name__}: {exc}")
            reports.append(rep)

    # Sort reports consistently for clean logs
    order = [m[0] for m in monitors]
    reports.sort(key=lambda r: next((i for i, n in enumerate(order) if n.split()[0].lower() in r.source.lower()), 99))

    print("\nSource Health:")
    for r in reports:
        status_icon = "OK " if r.ok else "ERR"
        detail = r.note if r.ok else r.error
        print(f"  [{status_icon}] {r.source:25s} | {detail}")

    payload = compile_briefing(
        gst_now=gst_now,
        baseline=baseline,
        curated=curated,
        reports=reports,
    )
    validate_payload(payload)

    if args.output_json:
        out_path = Path(args.output_json)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
        print(f"\nWrote compiled briefing JSON to {out_path}")

    print(f"\nCompiled Briefing: {payload['meta']['dateDisplay']} ({payload['meta']['statusPill']})")
    ub = payload["meta"].get("urgentBanner") or {}
    if ub.get("active"):
        print(f"  Urgent Banner: [{ub.get('label')}] {ub.get('headline')}")
    else:
        print("  Urgent Banner: inactive")

    for card in payload["advisories"]:
        print(f"  - [{card['category']:10s}] ({card['badge']}) {card['title']}")

    # Build GitHub Actions step summary
    summary_lines = [
        f"## Dubai Concierge Daily Briefing — {payload['meta']['dateDisplay']}",
        "",
        f"- **Status Pill**: `{payload['meta']['statusPill']}`",
        f"- **Total Advisories**: `{len(payload['advisories'])}`",
        f"- **Sources Healthy**: `{payload['meta']['sourcesOk']}`",
        f"- **Urgent Banner**: `{ub.get('headline') if ub.get('active') else 'None active'}`",
        "",
        "### Source Health",
        "| Source | Status | Details |",
        "|---|---|---|",
    ]
    for r in reports:
        summary_lines.append(f"| {r.source} | {'OK' if r.ok else 'ERROR'} | {r.note if r.ok else r.error} |")

    summary_lines.extend(["", "### Published Advisories", "| Category | Badge | Title |", "|---|---|---|"])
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

    print(f"\nPOSTing {len(payload['advisories'])} advisories to {args.publish_url} ...")
    status, resp_body = post_json(
        args.publish_url,
        payload,
        headers={"Authorization": f"Bearer {token}"},
        timeout=25,
        retries=1,
    )
    print(f"Publish response: HTTP {status} — {resp_body[:300]}")

    if status < 200 or status >= 300:
        summary_lines.extend(["", f"**Publish Status**: FAILED (`HTTP {status}`)"])
        _write_step_summary("\n".join(summary_lines))
        return 1

    summary_lines.extend(["", f"**Publish Status**: Published live (`HTTP {status}`)"])
    _write_step_summary("\n".join(summary_lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
