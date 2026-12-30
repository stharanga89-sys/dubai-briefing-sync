#!/usr/bin/env python3
"""Unit tests for the daily Dubai briefing compiler & scrapers."""

from __future__ import annotations

import datetime as dt
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

import sync_briefing as sb
from sources.civic_transit import _NOISE_RE
from sources.common import AdvisoryCandidate, GST_TZ, SourceReport, compute_payload_hash


class SyncBriefingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.curated = json.loads((REPO_ROOT / "data" / "curated_advisories.json").read_text(encoding="utf-8"))

    def test_advisory_candidate_emits_published_at(self) -> None:
        cand = AdvisoryCandidate(
            id="rta-road-notice",
            category="transit",
            category_label="Transit & Events",
            badge="Updated Today",
            badge_tone="amber",
            title="RTA Notice",
            chips=["Al Wasl Road"],
            description="Temporary diversion.",
            pub_date=dt.date(2026, 12, 16),
        )
        card = cand.to_card()
        self.assertEqual(card["publishedAt"], "2026-12-16T07:00:00+04:00")

    def test_rta_noise_filter_blocks_gitex_ai_pr_fluff(self) -> None:
        blob = "13 initiatives harnessing ai to advance mobility at gitex global 2026"
        self.assertIsNotNone(_NOISE_RE.search(blob))

    def test_fzn_and_ossiano_weekday_accuracy(self) -> None:
        items_by_id = {it["id"]: it for it in self.curated["activeAdvisories"]}
        fzn = items_by_id["fzn-michelin-reopens"]
        ossiano = items_by_id["ossiano-underwater-reopens"]

        # Wednesday (2026-12-16): open tonight, NOT "Reopens Tonight"
        wed = dt.date(2026, 12, 16)
        fzn_wed = sb._strip_curated_fields(fzn, wed)
        oss_wed = sb._strip_curated_fields(ossiano, wed)
        self.assertNotIn("Reopens Tonight", fzn_wed["badge"])
        self.assertNotIn("Reopens Tonight", fzn_wed["title"])
        self.assertNotIn("Reopens Tonight", oss_wed["badge"])
        self.assertEqual(fzn_wed["endDate"], "2027-05-31")
        self.assertEqual(oss_wed["endDate"], "2027-02-28")

        # Tuesday (2026-12-15): reopens tonight
        tue = dt.date(2026, 12, 15)
        self.assertIn("Reopens Tonight", sb._strip_curated_fields(fzn, tue)["badge"])
        self.assertIn("Reopens Tonight", sb._strip_curated_fields(ossiano, tue)["badge"])

        # Sunday (2026-12-20) & Monday (2026-12-21): closed today
        for closed_day in (dt.date(2026, 12, 20), dt.date(2026, 12, 21)):
            self.assertIn("Closed Today", sb._strip_curated_fields(fzn, closed_day)["badge"])
            self.assertIn("Closed Today", sb._strip_curated_fields(ossiano, closed_day)["badge"])

    def test_weather_card_does_not_get_road_diversion_desk_action(self) -> None:
        weather_card = {
            "id": "dubai-daily-weather",
            "category": "transit",
            "badgeTone": "emerald",
            "description": "Expect clear skies across Dubai today.",
        }
        enriched = sb._enrich_transit_card(weather_card)
        self.assertNotIn("S'hail", enriched["deskAction"])
        self.assertIn("Ideal outdoor conditions", enriched["deskAction"])

    def test_dec16_compile_has_no_stale_gitex_or_past_opera_dates(self) -> None:
        gst_now = dt.datetime(2026, 12, 16, 7, 0, tzinfo=GST_TZ)
        payload = sb.compile_briefing(
            gst_now=gst_now,
            baseline={},
            curated=self.curated,
            reports=[SourceReport(source="Test", url="", ok=True)],
        )
        sb.validate_payload(payload)
        self.assertEqual(payload["meta"]["urgentBanner"]["endDate"], "2026-12-31")
        blob = json.dumps(payload)
        self.assertNotIn("GITEX", blob)
        self.assertNotIn("Dec 8", blob)
        self.assertNotIn("Dec 10", blob)
        self.assertNotIn("launches Dec 11", blob)
        self.assertNotIn("From Dec 14", blob)

    def test_monday_and_sunday_compile_retains_ossiano_card(self) -> None:
        for day in (dt.date(2026, 12, 20), dt.date(2026, 12, 21)):
            gst_now = dt.datetime(day.year, day.month, day.day, 7, 0, tzinfo=GST_TZ)
            payload = sb.compile_briefing(
                gst_now=gst_now,
                baseline={},
                curated=self.curated,
                reports=[SourceReport(source="Test", url="", ok=True)],
            )
            dining_ids = [c["id"] for c in payload["advisories"] if c["category"] == "dining"]
            self.assertIn("ossiano-underwater-reopens", dining_ids, f"Ossiano missing on {day.isoformat()}")
            self.assertEqual(len(dining_ids), 5)

    def test_noise_filter_blocks_future_road_construction_pr(self) -> None:
        blob = "dubai's al mustaqbal street project to cut drive to difc, dwtc from 13 to 6 minutes"
        self.assertIsNotNone(_NOISE_RE.search(blob))

    def test_is_baseline_fresh_for_today_guard(self) -> None:
        today = dt.date(2026, 12, 21)
        fresh = {
            "meta": {"updatedAt": "2026-12-21T02:45:27Z", "emptyFallback": False},
            "advisories": [{"id": f"a{i}"} for i in range(5)],
        }
        stale = {
            "meta": {"updatedAt": "2026-12-20T02:45:27Z", "emptyFallback": False},
            "advisories": [{"id": f"a{i}"} for i in range(5)],
        }
        empty = {
            "meta": {"updatedAt": "2026-12-21T02:45:27Z", "emptyFallback": True},
            "advisories": [],
        }
        self.assertTrue(sb._is_baseline_fresh_for_today(fresh, today))
        self.assertFalse(sb._is_baseline_fresh_for_today(stale, today))
        self.assertFalse(sb._is_baseline_fresh_for_today(empty, today))

    def test_compile_briefing_emits_sync_meta_and_deterministic_hash(self) -> None:
        gst_now = dt.datetime(2026, 12, 21, 7, 0, tzinfo=GST_TZ)
        reports = [
            SourceReport(source="Open-Meteo Weather", url="", ok=True, duration_ms=420),
            SourceReport(source="Dubai Media Office", url="", ok=False, error="Timeout", duration_ms=2000),
        ]
        p1 = sb.compile_briefing(
            gst_now=gst_now,
            baseline={},
            curated=self.curated,
            reports=reports,
            sync_duration_ms=2450,
            trigger_source="workflow_dispatch",
        )
        p2 = sb.compile_briefing(
            gst_now=gst_now,
            baseline={},
            curated=self.curated,
            reports=reports,
            sync_duration_ms=9999,
            trigger_source="schedule",
        )
        sm = p1["meta"]["syncMeta"]
        self.assertEqual(sm["sourcesOk"], 1)
        self.assertEqual(sm["sourcesTotal"], 2)
        self.assertEqual(sm["degradedSources"], ["Dubai Media Office"])
        self.assertEqual(sm["durationMs"], 2450)
        self.assertEqual(sm["triggerSource"], "workflow_dispatched")
        self.assertEqual(p2["meta"]["syncMeta"]["triggerSource"], "schedule_triggered")
        self.assertEqual(sb.normalize_trigger_name("edge-failsafe"), "failsafe_executed")
        self.assertEqual(sb.normalize_trigger_name("cli"), "cli_invoked")
        self.assertEqual(len(sm["contentHash"]), 16)
        self.assertEqual(sm["contentHash"], p2["meta"]["syncMeta"]["contentHash"])
        p2["advisories"][0]["title"] = "Changed Title"
        self.assertNotEqual(sm["contentHash"], compute_payload_hash(p2))

    def test_verify_live_publish_and_prewarm_helpers(self) -> None:
        today = dt.date(2026, 12, 21)
        with mock.patch.object(
            sb,
            "fetch_json",
            return_value={
                "meta": {"emptyFallback": False, "dubaiDateIso": "2026-12-21", "contentHash": "abcdef1234567890"},
                "advisories": [{"id": "a1"}],
            },
        ):
            ok, note = sb._verify_live_publish("https://example.test/data/advisories.json", today)
            self.assertTrue(ok)
            self.assertIn("verified 1 live cards", note)

        with mock.patch.object(
            sb,
            "fetch_json",
            return_value={"meta": {"emptyFallback": True, "dubaiDateIso": "2026-12-21"}, "advisories": []},
        ):
            ok, _note = sb._verify_live_publish("https://example.test/data/advisories.json", today)
            self.assertFalse(ok)

        with mock.patch.object(
            sb,
            "post_json",
            return_value=(200, json.dumps({"ok": True, "results": {"ar": {"cacheStatus": "ai-translated"}}})),
        ):
            pw_ok, pw_note = sb._prewarm_translations("https://example.test/api/prewarm", "tok", ("ar",))
            self.assertTrue(pw_ok)
            self.assertIn("ar=ai-translated", pw_note)

    def test_advisory_candidate_optional_image_fields(self) -> None:
        local_cand = AdvisoryCandidate(
            id="ishq-dining",
            category="dining",
            category_label="Dining & Highlights",
            badge="Open Tonight",
            badge_tone="emerald",
            title="ISHQ Tasting Menu",
            chips=["Za'abeel"],
            description="Contemporary Indian tasting menu.",
            image_url="/images/dining-michelin.webp",
            image_alt="Candlelit fine dining table",
        )
        local_card = local_cand.to_card()
        self.assertEqual(local_card["imageUrl"], "/images/dining-michelin.webp")
        self.assertEqual(local_card["imageAlt"], "Candlelit fine dining table")

        for unsafe_url in ("javascript:alert(1)", "http://example.com/photo.jpg", "data:image/png;base64,AAAA"):
            bad_cand = AdvisoryCandidate(
                id="bad-img",
                category="dining",
                category_label="Dining & Highlights",
                badge="Open Tonight",
                badge_tone="neutral",
                title="Unsafe Image Test",
                chips=["Dubai"],
                description="Test unsafe image filtering.",
                image_url=unsafe_url,
                image_alt="Should not emit",
            )
            bad_card = bad_cand.to_card()
            self.assertNotIn("imageUrl", bad_card)
            self.assertNotIn("imageAlt", bad_card)


if __name__ == "__main__":
    unittest.main()
