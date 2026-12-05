"""Command line: uv run python -m nselab.data.cli <import|csv|gaps> ..."""
from __future__ import annotations

import argparse
import datetime as dt


def main() -> None:
    p = argparse.ArgumentParser(prog="nselab.data")
    sub = p.add_subparsers(dest="cmd", required=True)
    i = sub.add_parser("import", help="import new/changed CSV files from the data/ folder")
    i.add_argument("--force", action="store_true")
    c = sub.add_parser("csv", help="import one CSV for one symbol")
    c.add_argument("symbol")
    c.add_argument("path")
    g = sub.add_parser("gaps", help="report missing/partial days")
    g.add_argument("symbol", nargs="?", default="NIFTY")
    g.add_argument("--start", default="2026-01-01")
    g.add_argument("--end", default=dt.date.today().isoformat())
    a = p.parse_args()

    if a.cmd == "import":
        from .csv_import import import_folder
        print(import_folder(a.force, progress=lambda i, n, m: print(f"  {m} ({i + 1}/{n})")))
    elif a.cmd == "csv":
        from .csv_import import import_csv
        print(import_csv(a.symbol, a.path, replace=True))
    elif a.cmd == "gaps":
        from .store import gap_report
        r = gap_report(a.symbol, a.start, a.end)
        print(f"{a.symbol}: missing {len(r['missing'])} {r['missing'][:10]}, partial {len(r['partial'])} "
              f"{list(r['partial'].items())[:10]}, special {r['special_sessions']}")


if __name__ == "__main__":
    main()
