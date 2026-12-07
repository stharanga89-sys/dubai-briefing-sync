# Dubai Concierge Daily Briefing Sync

Automated daily `07:00 AM GST` (`03:00 UTC`) year-round GitHub Actions workflow (`.github/workflows/daily-briefing-sync.yml`) that runs zero-dependency Python 3.12 monitors across **7 live Dubai sources**, merges active date-gated concierge advisories and evergreen compliance rules, and publishes the compiled briefing JSON to `https://dubai-guest-guide.stharanga89.workers.dev/api/advisories`.

## Live Sources (7 Zero-Dependency Monitors)

- **Weather & Outdoor Comfort**
  - `https://api.open-meteo.com/v1/forecast` (live Dubai daily high/low °C, wind speed & gusts, rain probability, UV index, attire advice, and automatic severe weather / fog / storm banner escalation)
- **Civic, Transit & Major Events**
  - `https://www.rta.ae/wps/portal/rta/ae/home/news-and-media/all-news` (official RTA traffic improvements, road diversions, Metro/Tram, marine & event mobility updates)
  - `https://mediaoffice.ae/en/news` (Government of Dubai Media Office Sitecore JSON API + HTML fallback)
  - `https://www.khaleejtimes.com/api/v1/collections/uae.rss` (high-signal Dubai transit, festival, fireworks, and airport updates)
- **Dining Openings & Cultural Highlights**
  - `https://whatson.ae/feed/` (What's On Dubai weekly highlights & dining openings)
  - `https://www.timeoutdubai.com/wp-json/wp/v2/posts` (Time Out Dubai WP REST API — bypasses RSS 405 block)
  - `https://secretdubai.co/feed/` (Secret Dubai pop-ups, food halls & seasonal experiences)

## Curated & Evergreen Layers

- **`data/curated_advisories.json`**: Date-gated multi-day advisories (`startDate` / `endDate` in GST `YYYY-MM-DD`) such as GITEX GLOBAL, Al Wasl Road diversion, DSF Drone Shows, Madinat Festive Market, and Ossiano — items activate and expire automatically so nothing goes stale.
- **Evergreen Compliance**: Preserves `category: "compliance"` cards (dress code, evening curfews, beach club hold rules) and concierge contact numbers from the live `/data/advisories.json` baseline.
- **DXB Transfer Guide**: Always included and automatically adjusts wording during peak traffic or weekend travel windows.

## Setup (One-Time)

1. In your Cloudflare Worker (`dubai-guest-guide`), ensure the `CONCIERGE_TOKEN` secret and `GUEST_UPDATES` KV namespace are configured:
   ```bash
   npx wrangler secret put CONCIERGE_TOKEN
   ```
2. In this GitHub repository, add the matching Actions secret:
   - Go to **Settings → Secrets and variables → Actions → New repository secret**
   - Name: `CONCIERGE_TOKEN`
   - Value: The same bearer token configured on `dubai-guest-guide.stharanga89.workers.dev`
3. Trigger a manual test run anytime from **Actions → Daily Dubai Concierge Briefing Sync → Run workflow** (with optional `dry_run: true` to preview in the job summary before publishing).

## Local Usage (Zero Dependencies)

```bash
# Dry run (scrapes all 7 live sources & writes preview JSON without POSTing)
python3 scripts/sync_briefing.py --dry-run --output-json dry_run_briefing.json

# Publish live briefing
CONCIERGE_TOKEN=... python3 scripts/sync_briefing.py
```
