"""NSE trading calendar (capital market segment), IST.

Holiday lists come from NSE circulars (2026 list as used in day-trader-skill PR #86).
Update HOLIDAYS each year when NSE publishes the new list.
"""
from __future__ import annotations

import datetime as dt

MARKET_OPEN = dt.time(9, 15)
MARKET_CLOSE = dt.time(15, 30)          # last 1-minute candle starts 15:29
MINUTES_PER_DAY = 375                    # 09:15 .. 15:29 inclusive

HOLIDAYS: dict[str, str] = {
    # 2025
    "2025-02-26": "Mahashivratri",
    "2025-03-14": "Holi",
    "2025-03-31": "Id-Ul-Fitr (Ramadan Eid)",
    "2025-04-10": "Shri Mahavir Jayanti",
    "2025-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
    "2025-04-18": "Good Friday",
    "2025-05-01": "Maharashtra Day",
    "2025-08-15": "Independence Day",
    "2025-08-27": "Ganesh Chaturthi",
    "2025-10-02": "Mahatma Gandhi Jayanti / Dussehra",
    "2025-10-21": "Diwali Laxmi Pujan (Muhurat session only)",
    "2025-10-22": "Diwali Balipratipada",
    "2025-11-05": "Prakash Gurpurb Sri Guru Nanak Dev",
    "2025-12-25": "Christmas",
    # 2026 (NSE circulars NSE/CMTR/71775 and 72260)
    "2026-01-15": "Municipal Corporation election in Maharashtra",
    "2026-01-26": "Republic Day",
    "2026-03-03": "Holi",
    "2026-03-26": "Shri Ram Navami",
    "2026-03-31": "Shri Mahavir Jayanti",
    "2026-04-03": "Good Friday",
    "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
    "2026-05-01": "Maharashtra Day",
    "2026-05-28": "Bakri Id",
    "2026-06-26": "Muharram",
    "2026-09-14": "Ganesh Chaturthi",
    "2026-10-02": "Mahatma Gandhi Jayanti",
    "2026-10-20": "Dussehra",
    "2026-11-10": "Diwali Balipratipada",
    "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
    "2026-12-25": "Christmas",
}


def _d(day: dt.date | str) -> dt.date:
    return dt.date.fromisoformat(day) if isinstance(day, str) else day


def holiday_reason(day: dt.date | str) -> str | None:
    return HOLIDAYS.get(_d(day).isoformat())


def is_trading_day(day: dt.date | str) -> bool:
    d = _d(day)
    return d.weekday() < 5 and d.isoformat() not in HOLIDAYS


def trading_days(start: dt.date | str, end: dt.date | str) -> list[dt.date]:
    d, e = _d(start), _d(end)
    out = []
    while d <= e:
        if is_trading_day(d):
            out.append(d)
        d += dt.timedelta(days=1)
    return out


def minute_of_day(t: dt.time) -> int:
    return t.hour * 60 + t.minute


OPEN_MIN = minute_of_day(MARKET_OPEN)     # 555
CLOSE_MIN = minute_of_day(MARKET_CLOSE)   # 930
