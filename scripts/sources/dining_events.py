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


_LUXURY_SIGNAL_RE = re.compile(
    r"\b(?:michelin|fine\s+dining|tasting\s+menu|chef\b|residency|difc|j1\s+beach|"
    r"atlantis|one&only|one\s+za'abeel|burj\s+al\s+arab|four\s+seasons|bulgari|"
    r"mandarin\s+oriental|raffles|address\s+downtown|address\s+sky\s+view|"
    r"jumeirah\s+al\s+naseem|madinat\s+jumeirah|dubai\s+opera|alserkal|art\s+dubai|"
    r"palm\s+jumeirah|private\s+yacht|beach\s+club|rooftop)\b",
    re.I,
)


def _classify_item(title: str, desc: str) -> tuple[str, str, str, str, int] | None:
    """Apply the Desk Golden Rule: only verified luxury dining, culture, or VIP experiences."""
    blob = ascii_fold(f"{title} {desc}")
    if _EXCLUDE_RE.search(blob):
        return None
    if _OTHER_EMIRATE_RE.search(blob) and "dubai" not in blob:
        return None
    if "dubai" not in blob:
        return None
    if not _LUXURY_SIGNAL_RE.search(blob):
        return None

    is_culture = any(k in blob for k in ("dubai opera", "exhibition", "gallery", "art dubai", "alserkal", "orchestra", "ballet", "concert"))
    if is_culture:
        return ("lifestyle", "Culture & VIP Access", "Culture & VIP", "emerald", 78)

    if _DINING_RE.search(blob):
        is_michelin = "michelin" in blob or "residency" in blob or "tasting menu" in blob
        is_upcoming = any(k in blob for k in ("opening soon", "coming soon", "set to open", "slated to debut", "opening in "))
        if is_michelin:
            return ("dining", "Dining & Culinary", "Michelin & Chef Watch", "emerald", 84)
        if is_upcoming:
            return ("dining", "Dining & Culinary", "On the Radar", "amber", 80)
        return ("dining", "Dining & Culinary", "Now Open & Booking", "emerald", 76)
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
