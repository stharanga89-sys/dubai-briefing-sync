"""Zero-dependency live Dubai civic, RTA transit, and breaking event monitors."""

from __future__ import annotations

import datetime as dt
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET

from .common import (
    AdvisoryCandidate,
    SourceReport,
    ascii_fold,
    clean_ws,
    fetch_text,
    now_gst,
    parse_dmy_date,
    parse_rss_date,
    post_json,
    slugify,
    strip_html,
    trim_sentences,
)

RTA_NEWS_URL = "https://www.rta.ae/wps/portal/rta/ae/home/news-and-media/all-news"
RTA_ORIGIN = "https://www.rta.ae"

MO_NEWS_PAGE_URL = "https://mediaoffice.ae/en/news"
MO_HOME_URL = "https://mediaoffice.ae/en"
MO_API_URL = "https://mediaoffice.ae/api/feature/news/list"
MO_DEFAULT_SOURCE_ID = "{359D464C-9043-4B0A-8784-F63812DE41BD}"
MO_ORIGIN = "https://mediaoffice.ae"

KT_UAE_RSS_URL = "https://www.khaleejtimes.com/api/v1/collections/uae.rss"

# High-signal guest-relevant Dubai transit, civic & major event keywords
_TRANSIT_ALERT_RE = re.compile(
    r"\b(?:road\s+closure|road\s+closures|traffic\s+diversion|diversion|lane\s+closure|"
    r"detour|sheikh\s+zayed\s+road|sheikh\s+rashid\s+road|al\s+wasl|al\s+khail|al\s+qudra|"
    r"dubai\s+metro|dubai\s+tram|palm\s+monorail|rta\s+announces|free\s+parking|paid\s+parking|"
    r"service\s+hours|extended\s+hours|operating\s+hours|bus\s+route|shuttle|marine\s+cruise|"
    r"ferry|abra|water\s+taxi|salik|airport\s+terminal|dxb\s+airport|traffic\s+flow|"
    r"bridge\s+works|interchange|tunnel)\b",
    re.I,
)

_MAJOR_EVENT_RE = re.compile(
    r"\b(?:gitex|global\s+village|dubai\s+shopping\s+festival|\bdsf\b|fireworks|drone\s+show|"
    r"festive\s+market|new\s+year'?s?\s+eve|eid\s+al|art\s+dubai|gulfood|arab\s+health|"
    r"dubai\s+airshow|dubai\s+world\s+cup|dubai\s+fitness\s+challenge|dubai\s+run|dubai\s+ride|"
    r"coca-cola\s+arena|dubai\s+opera|expo\s+city|dwtc|world\s+trade\s+centre|marathon|"
    r"triathlon|parade|jebel\s+jais)\b",
    re.I,
)

_URGENT_DISRUPTION_RE = re.compile(
    r"\b(?:road\s+closure|road\s+closures|traffic\s+diversion|diversion|closed\s+to\s+traffic|"
    r"metro\s+delay|service\s+disruption|heavy\s+traffic|fog\s+alert|red\s+alert|amber\s+alert|"
    r"rain\s+alert|flooding|severe\s+weather|flight\s+delays|dxb\s+advisory)\b",
    re.I,
)

# Noise & non-guest topics to exclude
_NOISE_RE = re.compile(
    r"\b(?:mou\b|memorandum\s+of\s+understanding|dialogue\s+session|workshop|awarded|wins\s+award|"
    r"honours|honors|blood\s+donation|hospital|post-quantum|cyber\s+chief|beyond-6g|5g\b|6g\b|"
    r"food\s+wasted|halts\s+staff|renovation\s+costs|openai|crypto|bitcoin|stock\s+market|"
    r"shareholders|earnings|profit|murder|arrested|jailed|court\s+sentences|fraud|scam|"
    r"diplomatic|bilateral|ambassador|delegation\s+visits|dewa\s+transforms|agentic\s+ai|"
    r"narrative\s+of\s+the\s+union|concludes\s+national\s+month|2027\s+retail\s+calendar|"
    r"certified\s+female|automotive\s+technician|workers\s+could\s+get|"
    r"initiatives\s+harnessing\s+ai|smart\s+technologies|takes?\s+part\s+in\s+gitex|"
    r"will\s+take\s+part\s+in\s+gitex|digital\s+transformation|sustainability\s+report|"
    r"project\s+to\s+cut\s+drive|will\s+cut\s+travel\s+time|to\s+slash\s+travel\s+time|"
    r"to\s+cut\s+commute|contract\s+awarded\s+for|development\s+project\s+awarded|"
    r"master\s+plan\s+unveiled|vfs\s+global|visa,\s*attestation|attestation)\b",
    re.I,
)

_OTHER_EMIRATE_RE = re.compile(
    r"\b(?:abu\s+dhabi|yas\s+island|saadiyat|sharjah|ajman|fujairah|umm\s+al\s+quwain|"
    r"al\s+ain|ras\s+al\s+khaimah|\brak\b)\b",
    re.I,
)


def _extract_chips(title: str, desc: str, source_tag: str) -> list[str]:
    blob = ascii_fold(f"{title} {desc}")
    chips: list[str] = []
    pairs = [
        ("gitex", "GITEX / DWTC"),
        ("expo city", "Expo City Dubai"),
        ("global village", "Global Village"),
        ("fireworks", "Fireworks"),
        ("drone show", "Drone Show"),
        ("metro", "Dubai Metro"),
        ("tram", "Dubai Tram"),
        ("sheikh rashid", "Sheikh Rashid Rd"),
        ("sheikh zayed", "Sheikh Zayed Rd"),
        ("al wasl", "Al Wasl Road"),
        ("al qudra", "Al Qudra Road"),
        ("dubai creek", "Dubai Creek"),
        ("parking", "RTA Parking"),
        ("dxb", "DXB Airport"),
        ("jebel jais", "Day Trip • RAK"),
    ]
    for needle, label in pairs:
        if needle in blob and label not in chips:
            chips.append(label)
        if len(chips) == 2:
            break
    if source_tag not in chips:
        chips.append(source_tag)
    return chips[:3]


def _relative_badge(pub_date: dt.date | None, today: dt.date, is_urgent: bool) -> str:
    if is_urgent:
        return "Live Alert • Active"
    if not pub_date:
        return "Official Update"
    delta = (today - pub_date).days
    if delta <= 0:
        return "Updated Today"
    if delta == 1:
        return "Yesterday • Active"
    return f"{pub_date.day} {pub_date.strftime('%b')} • Active"


def fetch_rta_news(today_gst: dt.date | None = None, lookback_days: int = 3) -> SourceReport:
    """Scrape official RTA newsroom for guest-relevant Dubai road, Metro, marine, and traffic updates."""
    today = today_gst or now_gst().date()
    report = SourceReport(source="RTA Official Newsroom", url=RTA_NEWS_URL)

    try:
        _, _, html_text = fetch_text(RTA_NEWS_URL, timeout=22, retries=2)
    except Exception as exc:
        report.ok = False
        report.error = f"{type(exc).__name__}: {exc}"
        return report

    chunks = re.split(r'<div\s+class="[^"]*\bnews-1\b[^"]*"[^>]*>', html_text, flags=re.I)
    cards = chunks[1:] if len(chunks) > 1 else []
    report.scanned = len(cards)

    seen_urls: set[str] = set()
    for card in cards[:18]:
        href_m = re.search(r'href="([^"]*NewsDetails/[^"]+)"', card, re.I)
        if not href_m:
            continue
        full_url = urllib.parse.urljoin(RTA_ORIGIN, clean_ws(href_m.group(1)))
        if full_url in seen_urls:
            continue
        seen_urls.add(full_url)

        title = ""
        t_m = re.search(r'title="Click here to read about\s+([^"]+)"', card, re.I)
        if t_m:
            title = clean_ws(t_m.group(1))
        if not title:
            h_m = re.search(r"<h[2-5][^>]*>(.*?)</h[2-5]>", card, re.S | re.I)
            if h_m:
                title = strip_html(h_m.group(1))
        if not title:
            continue

        d_m = re.search(r'<p\s+class="born"[^>]*>(.*?)</p>', card, re.S | re.I)
        pub_date = parse_dmy_date(strip_html(d_m.group(1)) if d_m else "")
        if pub_date and (today - pub_date).days > lookback_days:
            continue

        summary = ""
        for p_m in re.finditer(r"<p(?![^>]*born)[^>]*>(.*?)</p>", card, re.S | re.I):
            pt = strip_html(p_m.group(1))
            if len(pt) >= 25:
                summary = pt
                break

        blob = ascii_fold(f"{title} {summary}")
        if _NOISE_RE.search(blob):
            continue
        if not (_TRANSIT_ALERT_RE.search(blob) or _MAJOR_EVENT_RE.search(blob)):
            continue

        is_urgent = bool(_URGENT_DISRUPTION_RE.search(blob)) and (
            pub_date is None or (today - pub_date).days <= 2
        )
        desc = summary or (
            f"Dubai RTA update: {title}. Check with the Concierge Desk for current chauffeur "
            f"routing, Metro connections, and transfer timing."
        )
        score = 88 if is_urgent else 72
        if pub_date and (today - pub_date).days <= 2:
            score += 8

        report.candidates.append(
            AdvisoryCandidate(
                id=f"rta-{slugify(title, 38)}",
                category="transit",
                category_label="Transit & Events",
                badge=_relative_badge(pub_date, today, is_urgent),
                badge_tone="amber" if is_urgent else "emerald" if "smoother" in blob or "capacity" in blob or "cruise" in blob else "neutral",
                title=f"RTA: {title}" if not title.lower().startswith("rta") else title,
                chips=_extract_chips(title, desc, "RTA Official"),
                description=trim_sentences(desc, 250),
                score=score,
                source=report.source,
                pub_date=pub_date,
                is_urgent_banner=is_urgent,
                urgent_label="RTA Traffic Alert" if is_urgent else "",
                urgent_detour="Allow extra transfer buffer or use Dubai Metro / alternate E11 & E44 corridors." if is_urgent else "",
            )
        )

    report.matched = len(report.candidates)
    report.note = f"scanned {report.scanned} cards, matched {report.matched} guest-relevant RTA advisories"
    return report


def _discover_mo_source_id() -> str:
    try:
        _, _, page_html = fetch_text(MO_NEWS_PAGE_URL, timeout=15, retries=1)
        m = re.search(r"sourceID['\"]?\s*[:=]\s*['\"](\{[0-9A-Fa-f-]+\})['\"]", page_html)
        if m:
            return m.group(1)
    except Exception:
        pass
    return MO_DEFAULT_SOURCE_ID


def _parse_mo_link_meta(detail_link: str) -> tuple[str, dt.date | None]:
    path = urllib.parse.urlsplit(detail_link).path.strip("/")
    parts = [p for p in path.split("/") if p]
    pub_date: dt.date | None = None
    if len(parts) >= 5 and re.fullmatch(r"\d{4}", parts[2]) and re.fullmatch(r"\d{2}-\d{2}", parts[4]):
        dd, mm = parts[4].split("-")
        try:
            pub_date = dt.date(int(parts[2]), int(mm), int(dd))
        except ValueError:
            pub_date = None
    slug = parts[-1] if parts else ""
    title = clean_ws(slug.replace("-", " ")).title()
    return title, pub_date


def _enrich_mo_article(url: str, fallback_title: str, fallback_summary: str) -> tuple[str, str]:
    try:
        _, _, page_html = fetch_text(url, timeout=18, retries=1)
        h1_m = re.search(r"<h1[^>]*>(.*?)</h1>", page_html, re.S | re.I)
        title = strip_html(h1_m.group(1)) if h1_m else fallback_title
        if not title or len(title) < 10:
            t_m = re.search(r"<title[^>]*>(.*?)</title>", page_html, re.S | re.I)
            title = strip_html(t_m.group(1)) if t_m else fallback_title
        meta_m = re.search(
            r'<meta[^>]+(?:name=["\']description["\']|property=["\']og:description["\'])[^>]+content=["\']([^"\']+)["\']',
            page_html,
            re.I,
        )
        summary = clean_ws(meta_m.group(1)) if meta_m else fallback_summary
        return title or fallback_title, summary or fallback_summary
    except Exception:
        return fallback_title, fallback_summary


def fetch_mediaoffice_news(today_gst: dt.date | None = None, lookback_days: int = 5) -> SourceReport:
    """Monitor Government of Dubai Media Office for official civic & major city-wide event alerts."""
    today = today_gst or now_gst().date()
    report = SourceReport(source="Dubai Media Office", url=MO_NEWS_PAGE_URL)
    source_id = _discover_mo_source_id()

    articles: list[dict] = []
    api_ok = False
    payload = {
        "sourceID": source_id,
        "pageNo": 1,
        "pageSize": 22,
        "culture": "en",
        "itemID": "",
        "SubCategory": "all",
        "newsDate": "",
        "newsKeyword": "",
    }
    try:
        status, raw = post_json(MO_API_URL, payload, timeout=22, retries=1)
        if status == 200:
            parsed = json.loads(raw)
            if isinstance(parsed, str) and parsed != "empty":
                parsed = json.loads(parsed)
            if isinstance(parsed, dict):
                items = parsed.get("Items") or []
                if items:
                    api_ok = True
                for it in items:
                    link = clean_ws(it.get("DetailPageLink") or "")
                    if not link:
                        continue
                    slug_title, pub_date = _parse_mo_link_meta(link)
                    title = clean_ws(it.get("NewsTitle") or "") or slug_title
                    intro = strip_html(it.get("IntroText") or it.get("FullText") or "")
                    articles.append(
                        {
                            "title": title,
                            "url": urllib.parse.urljoin(MO_ORIGIN, link),
                            "pub_date": pub_date,
                            "summary": intro,
                        }
                    )
    except Exception as exc:
        report.note = f"API warning ({exc}), trying HTML fallback"

    if not api_ok:
        try:
            _, _, home_html = fetch_text(MO_HOME_URL, timeout=18, retries=1)
            for m in re.finditer(r'<a[^>]+href="(/en/news/20\d{2}/[^"]+)"[^>]*>(.*?)</a>', home_html, re.S | re.I):
                link_path = clean_ws(m.group(1))
                slug_title, pub_date = _parse_mo_link_meta(link_path)
                title = strip_html(m.group(2)) or slug_title
                if len(title) >= 12:
                    articles.append(
                        {
                            "title": title,
                            "url": urllib.parse.urljoin(MO_ORIGIN, link_path),
                            "pub_date": pub_date,
                            "summary": "",
                        }
                    )
        except Exception as exc:
            report.ok = False
            report.error = f"{type(exc).__name__}: {exc}"
            return report

    seen_urls: set[str] = set()
    for art in articles:
        if art["url"] in seen_urls:
            continue
        seen_urls.add(art["url"])
        report.scanned += 1

        pub_date = art["pub_date"]
        if pub_date and (today - pub_date).days > lookback_days:
            continue

        blob = ascii_fold(f"{art['title']} {art['summary']}")
        if _NOISE_RE.search(blob):
            continue
        if _OTHER_EMIRATE_RE.search(blob) and "dubai" not in blob:
            continue
        if not (_TRANSIT_ALERT_RE.search(blob) or _MAJOR_EVENT_RE.search(blob)):
            continue

        exact_title, exact_summary = _enrich_mo_article(art["url"], art["title"], art["summary"])
        full_blob = ascii_fold(f"{exact_title} {exact_summary}")
        if _NOISE_RE.search(full_blob):
            continue

        is_urgent = bool(_URGENT_DISRUPTION_RE.search(full_blob)) and (
            pub_date is None or (today - pub_date).days <= 2
        )
        desc = exact_summary or f"Official Government of Dubai advisory: {exact_title}."
        report.candidates.append(
            AdvisoryCandidate(
                id=f"gdmo-{slugify(exact_title, 38)}",
                category="transit",
                category_label="Transit & Events",
                badge=_relative_badge(pub_date, today, is_urgent),
                badge_tone="amber" if is_urgent else "neutral",
                title=exact_title,
                chips=_extract_chips(exact_title, desc, "Dubai Media Office"),
                description=trim_sentences(desc, 250),
                score=86 if is_urgent else 68,
                source=report.source,
                pub_date=pub_date,
                is_urgent_banner=is_urgent,
                urgent_label="Dubai Civic Alert" if is_urgent else "",
                urgent_detour="Confirm transfer timings with the Concierge Desk before departure." if is_urgent else "",
            )
        )

    report.matched = len(report.candidates)
    report.note = f"scanned {report.scanned} releases, matched {report.matched} Dubai civic/event advisories"
    return report


def fetch_khaleej_times_uae(today_gst: dt.date | None = None, lookback_days: int = 3) -> SourceReport:
    """Monitor Khaleej Times UAE RSS for fresh Dubai transit, festival, fireworks, and airport updates."""
    today = today_gst or now_gst().date()
    report = SourceReport(source="Khaleej Times UAE", url=KT_UAE_RSS_URL)

    try:
        _, _, xml_text = fetch_text(KT_UAE_RSS_URL, timeout=20, retries=2)
        root = ET.fromstring(xml_text)
    except Exception as exc:
        report.ok = False
        report.error = f"{type(exc).__name__}: {exc}"
        return report

    items = root.findall(".//item")
    report.scanned = len(items)

    for it in items[:25]:
        title = strip_html(it.findtext("title") or "")
        desc = strip_html(it.findtext("description") or "")
        pub_date = parse_rss_date(it.findtext("pubDate") or "")
        if not title:
            continue
        if pub_date and (today - pub_date).days > lookback_days:
            continue

        blob = ascii_fold(f"{title} {desc}")
        if _NOISE_RE.search(blob):
            continue
        if _OTHER_EMIRATE_RE.search(blob) and "dubai" not in blob:
            continue
        if not (_TRANSIT_ALERT_RE.search(blob) or _MAJOR_EVENT_RE.search(blob)):
            continue
        # Must clearly be Dubai-relevant
        if not any(
            k in blob
            for k in (
                "dubai", "rta", "dxb", "global village", "gitex", "metro", "tram",
                "bluewaters", "jbr", "palm", "downtown", "burj", "sheikh zayed", "expo city",
            )
        ):
            continue

        is_urgent = bool(_URGENT_DISRUPTION_RE.search(blob)) and (
            pub_date is None or (today - pub_date).days <= 1
        )
        is_festive = any(k in blob for k in ("fireworks", "drone show", "festive", "global village", "dsf"))
        badge = "Breaking Alert" if is_urgent else ("Seasonal Highlight" if is_festive else _relative_badge(pub_date, today, False))
        tone = "amber" if is_urgent else ("emerald" if is_festive else "neutral")

        card_desc = desc if len(desc) >= 50 else (
            f"{title}. Ask the Concierge Desk for current timings, tickets, or private chauffeur arrangements."
        )

        report.candidates.append(
            AdvisoryCandidate(
                id=f"kt-{slugify(title, 40)}",
                category="transit",
                category_label="Transit & Events",
                badge=badge,
                badge_tone=tone,
                title=title,
                chips=_extract_chips(title, card_desc, "Dubai Update"),
                description=trim_sentences(card_desc, 250),
                score=85 if is_urgent else (78 if is_festive else 70),
                source=report.source,
                pub_date=pub_date,
                is_urgent_banner=is_urgent,
                urgent_label="Dubai Traffic / Civic Alert" if is_urgent else "",
                urgent_detour="Allow extra travel time and confirm routes with the Concierge Desk." if is_urgent else "",
            )
        )

    report.matched = len(report.candidates)
    report.note = f"scanned {report.scanned} RSS items, matched {report.matched} Dubai advisories"
    return report
