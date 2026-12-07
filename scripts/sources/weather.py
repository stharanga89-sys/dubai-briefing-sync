"""Zero-dependency live Dubai weather & outdoor comfort monitor via Open-Meteo."""

from __future__ import annotations

import datetime as dt

from .common import AdvisoryCandidate, SourceReport, fetch_json, now_gst

OPEN_METEO_URL = (
    "https://api.open-meteo.com/v1/forecast"
    "?latitude=25.2048&longitude=55.2708"
    "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m"
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,"
    "precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,uv_index_max"
    "&timezone=Asia%2FDubai&forecast_days=2"
)

_WMO_LABELS = {
    0: "Clear Skies",
    1: "Mostly Sunny",
    2: "Partly Cloudy",
    3: "Overcast Skies",
    45: "Morning Fog / Mist",
    48: "Dense Fog Advisory",
    51: "Light Drizzle",
    53: "Moderate Drizzle",
    55: "Steady Drizzle",
    61: "Light Rain",
    63: "Moderate Rain",
    65: "Heavy Rain",
    80: "Scattered Showers",
    81: "Rain Showers",
    82: "Heavy Showers",
    95: "Thunderstorm Risk",
    96: "Severe Thunderstorm",
    99: "Severe Storm & Hail",
}


def _wmo_label(code: int) -> str:
    return _WMO_LABELS.get(code, "Fair Weather")


def fetch_dubai_weather(today_gst: dt.date | None = None) -> SourceReport:
    """Fetch today's live Dubai weather from Open-Meteo and generate a concierge weather card."""
    today = today_gst or now_gst().date()
    report = SourceReport(source="Open-Meteo Dubai Weather", url=OPEN_METEO_URL)

    try:
        data = fetch_json(OPEN_METEO_URL, timeout=15, retries=2)
    except Exception as exc:
        report.ok = False
        report.error = f"{type(exc).__name__}: {exc}"
        return report

    daily = data.get("daily") or {}
    dates = daily.get("time") or []
    if not dates:
        report.ok = False
        report.error = "Open-Meteo returned empty daily forecast"
        return report

    idx = 0
    today_iso = today.isoformat()
    if today_iso in dates:
        idx = dates.index(today_iso)

    def _pick(key: str, default: float = 0.0) -> float:
        vals = daily.get(key) or []
        if idx < len(vals) and vals[idx] is not None:
            return float(vals[idx])
        return default

    t_max = round(_pick("temperature_2m_max", 28.0))
    t_min = round(_pick("temperature_2m_min", 20.0))
    rain_prob = round(_pick("precipitation_probability_max", 0.0))
    wind_max = round(_pick("wind_speed_10m_max", 12.0))
    gust_max = round(_pick("wind_gusts_10m_max", 20.0))
    uv_max = round(_pick("uv_index_max", 6.0), 1)
    wmo_code = int(_pick("weather_code", 0))
    condition = _wmo_label(wmo_code)

    report.scanned = 1

    # Assess severity & guest guidance
    is_storm = wmo_code in (63, 65, 81, 82, 95, 96, 99) or rain_prob >= 60
    is_fog = wmo_code in (45, 48)
    is_windy = gust_max >= 38 or wind_max >= 26
    is_extreme_heat = t_max >= 42
    is_cool_evening = t_min <= 21

    chips: list[str] = [f"High {t_max}°C / Low {t_min}°C"]
    if rain_prob >= 25:
        chips.append(f"{rain_prob}% Rain Chance")
    elif is_windy:
        chips.append(f"Gusts {gust_max} km/h")
    else:
        chips.append(f"Wind {wind_max} km/h")

    if is_cool_evening:
        chips.append("Light Jacket Tonight")
    elif is_extreme_heat:
        chips.append(f"Peak UV {uv_max:.0f}")
    elif uv_max >= 7:
        chips.append(f"UV Index {uv_max:.0f}")
    else:
        chips.append("Outdoor Dining Ideal")

    urgent = False
    urgent_label = ""
    urgent_detour = ""

    if is_storm:
        badge = f"Weather Alert • {t_max}°/{t_min}°C"
        tone = "amber"
        title = f"Dubai Weather Advisory: {condition} & Wet Roads"
        desc = (
            f"Forecast shows {condition.lower()} across Dubai today (high {t_max}°C, low {t_min}°C, "
            f"{rain_prob}% rain probability, gusts up to {gust_max} km/h). Allow +20–30 minutes for road "
            f"transfers, confirm outdoor terrace or desert bookings, and consider Dubai Metro during heavy showers."
        )
        urgent = True
        urgent_label = "Dubai Weather Alert"
        urgent_detour = (
            "Allow extra travel time on Sheikh Zayed Road & airport corridors; confirm outdoor dining or yacht plans with the concierge."
        )
    elif is_fog:
        badge = f"Fog Advisory • {t_max}°/{t_min}°C"
        tone = "amber"
        title = f"Dubai Weather: {condition} & Reduced Visibility"
        desc = (
            f"Early morning fog and mist may reduce visibility along coastal highways and airport approaches "
            f"before clearing to {t_max}°C (overnight low {t_min}°C). Allow an extra 15 minutes for early "
            f"morning DXB transfers and desert departures."
        )
        urgent = True
        urgent_label = "Visibility Advisory"
        urgent_detour = "Expect slower morning traffic on E11, E311, and DXB approaches until fog lifts."
    elif is_extreme_heat:
        badge = f"High Heat • {t_max}°/{t_min}°C"
        tone = "amber"
        title = f"Peak Summer Heat Advisory ({t_max}°C) & High UV"
        desc = (
            f"Expect {condition.lower()} with daytime highs reaching {t_max}°C (UV index {uv_max:.0f}) and "
            f"warm evenings near {t_min}°C. Schedule outdoor sightseeing, golf, or desert experiences for "
            f"early morning or sunset, and keep hydrated."
        )
        urgent = t_max >= 45
        urgent_label = "Extreme Heat Advisory"
        urgent_detour = "Avoid midday outdoor walking; request air-conditioned door-to-door chauffeur transfers."
    elif is_windy:
        badge = f"Breezy • {t_max}°/{t_min}°C"
        tone = "amber"
        title = f"Dubai Weather: {condition} & Coastal Wind Gusts"
        desc = (
            f"Today brings {condition.lower()} with a high of {t_max}°C, low of {t_min}°C, and wind gusts "
            f"reaching {gust_max} km/h along JBR, Palm Jumeirah, and open beaches. Yacht charters and "
            f"waterfront terraces may feel breezy—bring a light wrap for evening outings."
        )
    else:
        badge = f"Today • {t_max}°/{t_min}°C"
        tone = "emerald" if 20 <= t_max <= 33 else "neutral"
        title = f"Dubai Weather: {condition} ({t_max}°C High / {t_min}°C Low)"
        evening_tip = (
            "Carry a light jacket or wrap for outdoor dining, waterfront promenades, and desert evenings."
            if is_cool_evening
            else "Ideal conditions for beach clubs, poolside lounging, and evening terrace dining."
        )
        desc = (
            f"Expect {condition.lower()} across Dubai today with a daytime high of {t_max}°C, "
            f"overnight low of {t_min}°C, light winds around {wind_max} km/h, and {rain_prob}% rain chance. "
            f"{evening_tip}"
        )

    candidate = AdvisoryCandidate(
        id="dubai-daily-weather",
        category="transit",
        category_label="Transit & Events",
        badge=badge,
        badge_tone=tone,
        title=title,
        chips=chips,
        description=desc,
        score=95 if urgent else 82,
        source=report.source,
        pub_date=today,
        is_urgent_banner=urgent,
        urgent_label=urgent_label,
        urgent_detour=urgent_detour,
    )
    report.candidates.append(candidate)
    report.matched = 1
    report.note = f"{condition}, {t_max}°C/{t_min}°C, wind {wind_max} km/h (gusts {gust_max}), rain {rain_prob}%"
    return report
