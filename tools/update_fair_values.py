"""Справедлива вартість ОВДП від НБУ → data/fair-values.json (для телефонної програми).

The NBU publishes the file every business day, but without the header that lets a page on another site read it,
so a scheduled GitHub workflow fetches it and puts it next to the program. Public data only; standard library only.

    python3 tools/update_fair_values.py data/fair-values.json
"""

import json
import sys
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

URL = "https://bank.gov.ua/files/Fair_value/{day:%Y%m}/{day:%Y%m%d}_fv.txt"


def number(text):
    text = (text or "").strip().replace(",", ".")
    return float(text) if text else None


def parse(text):
    values, calc_date = {}, None
    for line in text.splitlines():
        parts = [p.strip() for p in line.split(";")]
        if len(parts) < 8 or parts[0].lower() == "calc_date":
            continue
        try:
            row_date = datetime.strptime(parts[0], "%d.%m.%Y").date()
            values[parts[1].upper()] = {"currency": parts[2].upper(), "fair_value": number(parts[3]), "ytm": number(parts[4]),
                                        "maturity": datetime.strptime(parts[7], "%d.%m.%Y").date().isoformat()}
        except (ValueError, IndexError):
            continue
        calc_date = max(calc_date, row_date) if calc_date else row_date
    if not values:
        raise ValueError("empty or changed format")
    return {"date": calc_date.isoformat(), "values": values}


def fetch(today=None):
    today = today or date.today()
    for back in range(10):  # weekends and holidays: the last business day's file
        day = today - timedelta(days=back)
        try:
            with urllib.request.urlopen(URL.format(day=day), timeout=30) as resp:  # noqa: S310 — fixed https URL
                return parse(resp.read(5_000_000).decode("cp1251"))
        except Exception:  # noqa: BLE001 — no file for that day
            continue
    raise SystemExit("no fair value file in the last 10 days")


if __name__ == "__main__":
    target = Path(sys.argv[1] if len(sys.argv) > 1 else "data/fair-values.json")
    data = fetch()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    print(f"{data['date']}: {len(data['values'])} bonds")
