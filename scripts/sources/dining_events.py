"""Zero-dependency live Dubai dining, openings, and cultural highlight monitors."""

from __future__ import annotations

import datetime as dt
import re

from .common import (
    AdvisoryCandidate,
    SourceReport,
    ascii_fold,
    fetch_json,
    fetch_text,
    now_gst,
    parse_iso_date,
    parse_rss_date,
    parse_rss_items,
    slugify,
    strip_html,
    trim_sentences,
)

RSS_HEADERS = {"Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"}

WHATSON_RSS_URL = "https://whatson.ae/feed/"
TIMEOUT_WP_JSON_URL = (
    "https://www.timeoutdubai.com/wp-json/wp/v2/posts"
    "?per_page=18&_fields=date,link,title,excerpt"
)
SECRET_DUBAI_RSS_URL = "https://secretdubai.co/feed/"

# High-signal luxury hotel guest dining & cultural experience keywords
_DINING_RE = re.compile(
    r"\b(?:restaurant|restaurants|dining|chef|michelin|tasting\s+menu|brunch|rooftop|"
    r"beach\s+club|lounge|cocktail|bar\b|bars\b|cafe|cafes|izakaya|italian|japanese|"
    r"french|seafood|truffle|festive\s+market|afternoon\s+tea|foodhall|food\s+hall|"
    r"pop-up|popup|gastronomy|new\s+openings|book\s+right\s+now|underrated\s+dubai)\b",
    re.I,
)

_CULTURE_WEEKLY_RE = re.compile(
    r"\b(?:things\s+to\s+do\s+in\s+dubai|festive|opera|concert|exhibition|art\s+gallery|"
    r"museum|fireworks|drone\s+show|market|winter\s+garden|christmas|jebel\s+jais|"
    r"global\s+village|city\s+walk|madinat|difc|palm\s+jumeirah|downtown\s+dubai|"
    r"dubai\s+mall|dubai\s+festival\s+city)\b",
    re.I,
)

# Filter out sponsored advertorials, generic listicles, gossip, giveaways, public-holiday HR hacks, and non-Dubai emirates
_EXCLUDE_RE = re.compile(
    r"(?:\bsponsored\s*:|\b(?:paid\s+partnership|celebrities\s+spotted|free\s+sandwiches|"
    r"giving\s+away|giveaway|competition|win\s+a|leave\s+hacks?|days\s+off\s+in\s+202\d|"
    r"public\s+holiday|residence\s+permit|visa\s+renew|emirates\s+id|formula\s+1|"
    r"grand\s+prix|evanescence|sports\s+bar|voco\s+bonnington|viral\s+desserts|"
    r"plans\s+for\s+2027|headline\s+act\s+2027|things\s+to\s+do\s+in\s+dubai\s+this\s+week|"
    r"best\s+new\s+restaurants\s+and\s+bars|seriously\s+underrated|tourist\s+traps?|"
    r"editor-approved\s+things)\b)",
    re.I,
)

_OTHER_EMIRATE_RE = re.compile(
    r"\b(?:abu\s+dhabi|ras\s+al\s+khaimah|\brak\b|sharjah|ajman|fujairah|al\s+ain|"
    r"yas\s+island|saadiyat|al\s+marjan)\b",
    re.I,
)

_DAY_TRIP_OK_RE = re.compile(r"\bjebel\s+jais\b", re.I)


def _infer_dining_chips(title: str, desc: str, source_tag: str) -> list[str]:
    blob = ascii_fold(f"{title} {desc}")
    chips: list[str] = []
    checks = [
        ("difc", "DIFC"),
        ("downtown", "Downtown Dubai"),
        ("palm jumeirah", "Palm Jumeirah"),
        ("the palm", "Palm Jumeirah"),
        ("jbr", "JBR"),
        ("bluewaters", "Bluewaters"),
        ("marina", "Dubai Marina"),
        ("dubai mall", "Dubai Mall"),
        ("festival city", "Dubai Festival City"),
        ("city walk", "City Walk"),
        ("madinat", "Madinat Jumeirah"),
        ("jebel jais", "Day Trip • 90m"),
        ("brunch", "Weekend Brunch"),
        ("italian", "Italian Dining"),
        ("seafood", "Seafood"),
        ("festive", "Festive Season"),
        ("this week", "This Week"),
    ]
    for needle, label in checks:
        if needle in blob and label not in chips:
            chips.append(label)
        if len(chips) == 2:
            break
    if not chips:
        chips.append("Concierge Pick")
    chips.append(source_tag)
    return chips[:3]


def _classify_item(title: str, desc: str) -> tuple[str, str, str, str, int] | None:
    """Return (category, category_label, badge, badge_tone, score) or None if irrelevant."""
    blob = ascii_fold(f"{title} {desc}")
    if _EXCLUDE_RE.search(blob):
        return None
    if _OTHER_EMIRATE_RE.search(blob) and "dubai" not in blob and not _DAY_TRIP_OK_RE.search(blob):
        return None
    if "dubai" not in blob and not _DAY_TRIP_OK_RE.search(blob):
        return None

    # Special day-trip reopening (e.g. Jebel Jais) goes to Transit & Events
    if _DAY_TRIP_OK_RE.search(blob):
        return ("transit", "Transit & Events", "Day Trip Update", "emerald", 74)

    is_dining = bool(_DINING_RE.search(blob))
    is_weekly = bool(re.search(r"\bthings\s+to\s+do\s+in\s+dubai\s+this\s+week\b", blob))
    is_culture = bool(_CULTURE_WEEKLY_RE.search(blob))

    if is_weekly:
        return ("dining", "Dining & Highlights", "This Week in Dubai", "emerald", 82)
    if is_dining:
        is_new = any(k in blob for k in ("new restaurant", "best new", "officially opened", "brings", "michelin", "chef", "rooftop"))
        return (
            "dining",
            "Dining & Highlights",
            "New Opening" if is_new else "Dining Highlight",
            "emerald" if is_new else "neutral",
            80 if is_new else 72,
        )
    if is_culture:
        return ("dining", "Dining & Highlights", "City Highlight", "neutral", 66)
    return None


def fetch_whatson_dubai(today_gst: dt.date | None = None, lookback_days: int = 4) -> SourceReport:
    """Monitor What's On Dubai RSS for fresh Dubai dining openings & weekly highlights."""
    today = today_gst or now_gst().date()
    report = SourceReport(source="What's On Dubai", url=WHATSON_RSS_URL)

    try:
        _, _, xml_text = fetch_text(WHATSON_RSS_URL, headers=RSS_HEADERS, timeout=20, retries=2)
        items = parse_rss_items(xml_text)
    except Exception as exc:
        report.ok = False
        report.error = f"{type(exc).__name__}: {exc}"
        return report

    report.scanned = len(items)

    for it in items[:20]:
        title = it["title"]
        desc = it["description"]
        pub_date = parse_rss_date(it["pubDate"])
        if not title:
            continue
        if pub_date and (today - pub_date).days > lookback_days:
            continue

        classified = _classify_item(title, desc)
        if not classified:
            continue
        cat, cat_label, badge, tone, score = classified
        card_desc = desc if len(desc) >= 45 else f"{title}. Speak with the Concierge Desk for priority table reservations and chauffeur transfers."

        report.candidates.append(
            AdvisoryCandidate(
                id=f"wo-{slugify(title, 40)}",
                category=cat,
                category_label=cat_label,
                badge=badge,
                badge_tone=tone,
                title=title,
                chips=_infer_dining_chips(title, card_desc, "What's On Dubai"),
                description=trim_sentences(card_desc, 250),
                score=score + (4 if pub_date == today else 0),
                source=report.source,
                pub_date=pub_date,
            )
        )

    report.matched = len(report.candidates)
    report.note = f"scanned {report.scanned} RSS items, matched {report.matched} Dubai highlights"
    return report


def fetch_timeout_dubai(today_gst: dt.date | None = None, lookback_days: int = 4) -> SourceReport:
    """Monitor Time Out Dubai via WP REST API for curated Dubai dining & weekly picks."""
    today = today_gst or now_gst().date()
    report = SourceReport(source="Time Out Dubai", url=TIMEOUT_WP_JSON_URL)

    try:
        posts = fetch_json(TIMEOUT_WP_JSON_URL, timeout=20, retries=2)
        if not isinstance(posts, list):
            raise ValueError("Unexpected WP-JSON response type")
    except Exception as exc:
        report.ok = False
        report.error = f"{type(exc).__name__}: {exc}"
        return report

    report.scanned = len(posts)
    for post in posts:
        title = strip_html((post.get("title") or {}).get("rendered") or "")
        excerpt = strip_html((post.get("excerpt") or {}).get("rendered") or "")
        pub_date = parse_iso_date(post.get("date") or "")
        if not title:
            continue
        if pub_date and (today - pub_date).days > lookback_days:
            continue

        classified = _classify_item(title, excerpt)
        if not classified:
            continue
        cat, cat_label, badge, tone, score = classified
        card_desc = excerpt if len(excerpt) >= 45 else f"{title}. Contact the Concierge Desk for tailored recommendations and reservations."

        report.candidates.append(
            AdvisoryCandidate(
                id=f"to-{slugify(title, 40)}",
                category=cat,
                category_label=cat_label,
                badge=badge,
                badge_tone=tone,
                title=title,
                chips=_infer_dining_chips(title, card_desc, "Time Out Dubai"),
                description=trim_sentences(card_desc, 250),
                score=score + (3 if pub_date == today else 0),
                source=report.source,
                pub_date=pub_date,
            )
        )

    report.matched = len(report.candidates)
    report.note = f"scanned {report.scanned} WP-JSON posts, matched {report.matched} Dubai highlights"
    return report


def fetch_secret_dubai(today_gst: dt.date | None = None, lookback_days: int = 7) -> SourceReport:
    """Monitor Secret Dubai RSS for fresh Dubai openings, food halls, and seasonal pop-ups."""
    today = today_gst or now_gst().date()
    report = SourceReport(source="Secret Dubai", url=SECRET_DUBAI_RSS_URL)

    try:
        _, _, xml_text = fetch_text(SECRET_DUBAI_RSS_URL, headers=RSS_HEADERS, timeout=20, retries=2)
        items = parse_rss_items(xml_text)
        if not items:
            raise ValueError("No RSS items found in Secret Dubai feed")
    except Exception as exc:
        report.ok = False
        report.error = f"{type(exc).__name__}: {exc}"
        return report

    report.scanned = len(items)

    for it in items[:15]:
        title = it["title"]
        desc = it["description"]
        pub_date = parse_rss_date(it["pubDate"])
        if not title:
            continue
        if pub_date and (today - pub_date).days > lookback_days:
            continue

        classified = _classify_item(title, desc)
        if not classified:
            continue
        cat, cat_label, badge, tone, score = classified
        card_desc = desc if len(desc) >= 45 else f"{title}. Speak with the Concierge Desk for directions and booking support."

        report.candidates.append(
            AdvisoryCandidate(
                id=f"sd-{slugify(title, 40)}",
                category=cat,
                category_label=cat_label,
                badge=badge,
                badge_tone=tone,
                title=title,
                chips=_infer_dining_chips(title, card_desc, "Secret Dubai"),
                description=trim_sentences(card_desc, 250),
                score=score - 2,
                source=report.source,
                pub_date=pub_date,
            )
        )

    report.matched = len(report.candidates)
    report.note = f"scanned {report.scanned} RSS items, matched {report.matched} Dubai highlights"
    return report
