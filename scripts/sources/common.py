"""Shared zero-dependency HTTP, RSS/HTML sanitization, GST date, and deduplication utilities."""

from __future__ import annotations

import datetime as dt
import email.utils
import gzip
import hashlib
import html
import json
import random
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zlib
from dataclasses import dataclass, field
from typing import Any

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

GST_TZ = dt.timezone(dt.timedelta(hours=4), name="GST")

DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate",
}

_STOPWORDS = frozenset(
    {
        "the", "and", "for", "with", "from", "into", "that", "this", "your",
        "are", "was", "were", "will", "has", "have", "had", "not", "all",
        "its", "you", "our", "out", "new", "now", "here", "know", "about",
        "over", "under", "across", "near", "open", "opens", "opening", "set",
        "dubai", "uae", "2026", "2027", "december", "january", "february",
        "march", "april", "may", "june", "july", "august", "september",
        "october", "november", "day", "days", "week", "month", "year",
    }
)


def now_gst() -> dt.datetime:
    """Return the current datetime in Asia/Dubai (GST, UTC+4)."""
    return dt.datetime.now(GST_TZ)


def format_dubai_date(ts: dt.datetime | None = None) -> str:
    """Format date like 'Monday, 7 December 2026'."""
    t = ts or now_gst()
    return f"{t.strftime('%A')}, {t.day} {t.strftime('%B %Y')}"


def format_dubai_time(ts: dt.datetime | None = None) -> str:
    """Format 24-hour Dubai time like '07:00'."""
    t = ts or now_gst()
    return t.strftime("%H:%M")


def parse_iso_date(raw: str) -> dt.date | None:
    if not raw:
        return None
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", raw)
    if not m:
        return None
    try:
        return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def parse_dmy_date(raw: str) -> dt.date | None:
    if not raw:
        return None
    m = re.search(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})", raw)
    if not m:
        return None
    try:
        return dt.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None


def parse_rss_date(raw: str) -> dt.date | None:
    if not raw:
        return None
    try:
        parsed = email.utils.parsedate_to_datetime(raw)
        if parsed.tzinfo is not None:
            parsed = parsed.astimezone(GST_TZ)
        return parsed.date()
    except (TypeError, ValueError):
        return parse_iso_date(raw) or parse_dmy_date(raw)


def _decompress(raw: bytes, encoding: str | None) -> bytes:
    enc = (encoding or "").lower().strip()
    if enc == "gzip":
        try:
            return gzip.decompress(raw)
        except OSError:
            return raw
    if enc == "deflate":
        try:
            return zlib.decompress(raw)
        except zlib.error:
            try:
                return zlib.decompress(raw, -zlib.MAX_WBITS)
            except zlib.error:
                return raw
    return raw


def _retry_delay(attempt: int, retry_after: str | None = None) -> float:
    """Compute bounded jittered exponential backoff, honoring numeric Retry-After when present."""
    if retry_after:
        try:
            parsed = float(str(retry_after).strip())
            if parsed > 0:
                return min(10.0, max(0.5, parsed))
        except ValueError:
            pass
    base = min(8.0, 1.2 * (2 ** attempt))
    return base + random.uniform(0.05, 0.35)


def compute_payload_hash(payload: dict[str, Any]) -> str:
    """Compute a deterministic 16-char SHA-256 hex digest over visible briefing content."""
    meta = payload.get("meta") if isinstance(payload, dict) else {}
    if not isinstance(meta, dict):
        meta = {}
    banner = meta.get("urgentBanner") if isinstance(meta.get("urgentBanner"), dict) else {}
    advisories = payload.get("advisories") if isinstance(payload, dict) else []
    if not isinstance(advisories, list):
        advisories = []
    canonical = {
        "dateDisplay": str(meta.get("dateDisplay") or ""),
        "urgentBanner": {
            "headline": str(banner.get("headline") or ""),
            "summary": str(banner.get("summary") or ""),
            "detourAdvice": str(banner.get("detourAdvice") or ""),
        }
        if banner.get("active")
        else None,
        "advisories": [
            [
                str(a.get("id") or ""),
                str(a.get("category") or ""),
                str(a.get("badge") or ""),
                str(a.get("title") or ""),
                str(a.get("description") or ""),
                [str(c) for c in (a.get("chips") or [])],
            ]
            for a in advisories
            if isinstance(a, dict)
        ],
    }
    raw = json.dumps(canonical, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def fetch_text(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: int = 20,
    retries: int = 2,
) -> tuple[int, str, str]:
    """Fetch URL via HTTP GET and return (status, final_url, decoded_text)."""
    req_headers = dict(DEFAULT_HEADERS)
    if headers:
        req_headers.update(headers)

    last_err: Exception | None = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, headers=req_headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = _decompress(resp.read(), resp.headers.get("Content-Encoding"))
                charset = resp.headers.get_content_charset() or "utf-8"
                return resp.status, resp.geturl(), raw.decode(charset, errors="replace")
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(_retry_delay(attempt, exc.headers.get("Retry-After") if exc.headers else None))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
            if attempt < retries:
                time.sleep(_retry_delay(attempt))
                continue
            raise
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def fetch_json(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: int = 20,
    retries: int = 2,
) -> Any:
    """Fetch JSON via HTTP GET."""
    merged = {"Accept": "application/json, */*"}
    if headers:
        merged.update(headers)
    _, _, text = fetch_text(url, headers=merged, timeout=timeout, retries=retries)
    return json.loads(text)


def post_json(
    url: str,
    payload: Any,
    *,
    headers: dict[str, str] | None = None,
    timeout: int = 25,
    retries: int = 1,
) -> tuple[int, str]:
    """POST JSON payload and return (status_code, response_text)."""
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req_headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, */*",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json; charset=utf-8",
    }
    if headers:
        req_headers.update(headers)

    last_err: Exception | None = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, data=body, headers=req_headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = _decompress(resp.read(), resp.headers.get("Content-Encoding"))
                charset = resp.headers.get_content_charset() or "utf-8"
                return resp.status, raw.decode(charset, errors="replace")
        except urllib.error.HTTPError as exc:
            err_body = ""
            try:
                err_raw = _decompress(exc.read(), exc.headers.get("Content-Encoding"))
                err_body = err_raw.decode("utf-8", errors="replace")
            except Exception:
                pass
            if exc.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(_retry_delay(attempt, exc.headers.get("Retry-After") if exc.headers else None))
                continue
            return exc.code, err_body or str(exc)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
            if attempt < retries:
                time.sleep(_retry_delay(attempt))
                continue
            raise
    raise RuntimeError(f"Failed to POST {url}: {last_err}")


def clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip()


def strip_html(text: str) -> str:
    """Strip HTML tags, unescape entities, and sanitize unsafe angle brackets."""
    if not text:
        return ""
    # Remove script/style blocks first
    cleaned = re.sub(r"<(?:script|style)[^>]*>.*?</(?:script|style)>", " ", text, flags=re.S | re.I)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = html.unescape(cleaned)
    cleaned = cleaned.replace("<", "").replace(">", "")
    # Remove WordPress trailing boilerplate like "The post ... appeared first on ..."
    cleaned = re.sub(r"\s*The post\s+.+?\s+appeared first on\s+.+$", "", cleaned, flags=re.I)
    cleaned = re.sub(r"\s*\[\u2026\]|\s*\[\.\.\.\]", "...", cleaned)
    return clean_ws(cleaned)


def safe_plain_text(text: str) -> str:
    """Ensure plain text is safe for direct DOM interpolation in public/index.html."""
    return clean_ws(html.unescape(text or "").replace("<", "").replace(">", ""))


def ascii_fold(text: str) -> str:
    norm = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in norm if not unicodedata.combining(ch)).lower()


def slugify(text: str, max_len: int = 44) -> str:
    s = ascii_fold(text)
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return (s[:max_len].rstrip("-")) or "advisory"


def content_tokens(text: str) -> set[str]:
    """Extract informative lowercase tokens for cross-source deduplication."""
    words = re.findall(r"[a-z0-9]{3,}", ascii_fold(text))
    return {w for w in words if w not in _STOPWORDS}


def is_similar_advisory(a_title: str, a_desc: str, b_title: str, b_desc: str) -> bool:
    """Return True if two advisories describe the same topic/event."""
    at = content_tokens(a_title)
    bt = content_tokens(b_title)
    if at and bt:
        overlap = len(at & bt)
        min_len = min(len(at), len(bt))
        if min_len >= 2 and (overlap / min_len) >= 0.6:
            return True
        if overlap >= 3:
            return True

    # Shared distinctive topic anchors (e.g. GITEX, Global Village, DSF, Al Wasl, Madinat)
    anchors = (
        "gitex", "global village", "al wasl", "sheikh rashid", "madinat",
        "jebel jais", "marks spencer", "ocean basket", "drone show",
        "al qudra", "bluewaters", "dubai festival city", "expo city",
    )
    a_blob = ascii_fold(f"{a_title} {a_desc}")
    b_blob = ascii_fold(f"{b_title} {b_desc}")
    for anchor in anchors:
        if anchor in a_blob and anchor in b_blob:
            return True
    return False


def trim_sentences(text: str, max_chars: int = 240) -> str:
    """Trim plain text cleanly to 1-2 sentences within max_chars with terminal punctuation."""
    clean = safe_plain_text(text)
    if not clean:
        return ""
    if len(clean) <= max_chars:
        if clean[-1] not in ".!?…":
            clean += "."
        return clean
    parts = re.split(r"(?<=[.!?])\s+", clean)
    out = ""
    for part in parts:
        candidate = f"{out} {part}".strip() if out else part
        if len(candidate) <= max_chars:
            out = candidate
        else:
            break
    if out and len(out) >= 60:
        if out[-1] not in ".!?…":
            out += "."
        return out
    return clean[: max_chars - 1].rstrip(" ,;:-") + "…"


def parse_rss_items(xml_text: str) -> list[dict[str, str]]:
    """Parse RSS <item> elements using ElementTree with a regex fallback for minor XML quirks."""
    import xml.etree.ElementTree as ET

    items: list[dict[str, str]] = []
    try:
        root = ET.fromstring(xml_text)
        for it in root.findall(".//item"):
            items.append(
                {
                    "title": strip_html(it.findtext("title") or ""),
                    "description": strip_html(it.findtext("description") or ""),
                    "pubDate": clean_ws(it.findtext("pubDate") or ""),
                    "link": clean_ws(it.findtext("link") or ""),
                }
            )
        if items:
            return items
    except ET.ParseError:
        pass

    # Regex fallback for slightly malformed RSS XML
    for block in re.findall(r"<item\b[\s\S]*?</item>", xml_text, flags=re.I):
        def _tag(name: str) -> str:
            m = re.search(
                rf"<{name}\b[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</{name}>",
                block,
                flags=re.I,
            )
            return m.group(1) if m else ""

        items.append(
            {
                "title": strip_html(_tag("title")),
                "description": strip_html(_tag("description")),
                "pubDate": clean_ws(_tag("pubDate")),
                "link": clean_ws(_tag("link")),
            }
        )
    return items


@dataclass
class AdvisoryCandidate:
    """Scored candidate advisory produced by a live source scraper."""

    id: str
    category: str  # "transit" | "dining"
    category_label: str  # "Transit & Events" | "Dining & Highlights"
    badge: str
    badge_tone: str  # "emerald" | "amber" | "neutral"
    title: str
    chips: list[str]
    description: str
    score: int = 50
    source: str = ""
    pub_date: dt.date | None = None
    is_urgent_banner: bool = False
    urgent_label: str = ""
    urgent_detour: str = ""
    image_url: str = ""
    image_alt: str = ""

    def to_card(self) -> dict[str, Any]:
        card: dict[str, Any] = {
            "id": slugify(self.id, max_len=48),
            "category": self.category,
            "categoryLabel": self.category_label,
            "badge": safe_plain_text(self.badge)[:42],
            "badgeTone": self.badge_tone if self.badge_tone in ("emerald", "amber", "neutral") else "neutral",
            "title": safe_plain_text(self.title)[:115],
            "chips": [safe_plain_text(c)[:34] for c in self.chips[:3] if safe_plain_text(c)],
            "description": trim_sentences(self.description, max_chars=260),
        }
        if self.pub_date is not None:
            card["publishedAt"] = f"{self.pub_date.isoformat()}T07:00:00+04:00"
        img_url = str(self.image_url or "").strip()
        if img_url and (img_url.startswith("/images/") or img_url.lower().startswith("https://")):
            card["imageUrl"] = img_url[:512]
            if self.image_alt:
                card["imageAlt"] = safe_plain_text(self.image_alt)[:160]
        return card


@dataclass
class SourceReport:
    source: str
    url: str
    ok: bool = True
    scanned: int = 0
    matched: int = 0
    error: str = ""
    note: str = ""
    duration_ms: int = 0
    candidates: list[AdvisoryCandidate] = field(default_factory=list)
