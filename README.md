# Dubai Concierge Intelligence — Daily Operational Briefing Sync

Automated daily `07:00 AM GST` (`03:00 UTC`) year-round GitHub Actions workflow (`.github/workflows/daily-briefing-sync.yml`) and Cloudflare Worker (`worker/`) delivering a verified, internal hotel-concierge-only operational briefing to https://dubai-guest-guide.stharanga89.workers.dev.

Implements the 5-section [Dubai Concierge Desk: Daily Operational Briefing Protocol](PROTOCOL.md):
1. **Executive Desk Summary** (Top 5 shift-handover takeaways, `01`–`05`)
2. **Guest Movement & Transfer Advisory** (`Guest Impact` + `Desk Action`)
3. **Dining & Culinary Intelligence** (*Now Open & Booking*, *On the Radar*, *Michelin & Chef Watch* with dynamic day-of-week dark-day awareness)
4. **Luxury Lifestyle, Culture & VIP Access**
5. **Proactive Desk Recommendations** (3–5 timely picks) + **Desk Rules**

## Vetted Live Sources (6 Zero-Dependency Monitors)

- **Weather & Marine**: `https://api.open-meteo.com/v1/forecast` (live Dubai highs/lows, wind gusts, rain probability, fog/storm escalation)
- **Civic & Transit**:
  - `https://www.rta.ae/wps/portal/rta/ae/home/news-and-media/all-news` (RTA Official Newsroom)
  - `https://mediaoffice.ae/en/news` (Government of Dubai Media Office)
  - `https://www.khaleejtimes.com/api/v1/collections/uae.rss` (verified civic/transit/airport alerts)
- **Luxury Hospitality & Culture** (strictly vetted under The Desk Golden Rule):
  - `https://whatson.ae/feed/`
  - `https://www.timeoutdubai.com/wp-json/wp/v2/posts`

## Repository Structure

```text
├── .github/workflows/daily-briefing-sync.yml  # 07:00 AM GST daily cron + manual dispatch
├── PROTOCOL.md                                # Concierge Desk operational briefing standard
├── data/curated_advisories.json               # Date-gated active advisories & evergreen rules
├── scripts/
│   ├── sync_briefing.py                       # Briefing compiler & /api/advisories publisher
│   └── sources/                               # Zero-dependency Python 3.12 live monitors
└── worker/                                    # Deployed Cloudflare Worker (UI + KV routing + security headers)
    ├── wrangler.jsonc
    ├── src/worker.js
    └── public/{index.html,manifest.json,sw.js,_headers}
```

## Local Verification

```bash
# Dry run for today (writes preview JSON without POSTing)
python3 scripts/sync_briefing.py --dry-run --output-json dry_run_briefing.json

# Dry run for a specific GST date (e.g. test Tuesday Michelin dark-day switching)
python3 scripts/sync_briefing.py --dry-run --date 2026-12-08

# Publish live briefing
CONCIERGE_TOKEN=... python3 scripts/sync_briefing.py
```
