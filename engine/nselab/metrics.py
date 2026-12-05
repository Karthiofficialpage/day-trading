"""Performance metrics and Day / Week / Month / Year / Session aggregations (all in ₹)."""
from __future__ import annotations

import math

import numpy as np
import pandas as pd


def _r(x, n=2):
    return None if x is None or (isinstance(x, float) and (math.isnan(x) or math.isinf(x))) else round(float(x), n)


def summarize(trades: pd.DataFrame, equity: pd.DataFrame, capital: float) -> dict:
    out: dict = {"capital": capital}
    if trades.empty:
        out.update({"trades": 0, "net": 0.0, "gross": 0.0, "charges": 0.0, "ending_capital": capital,
                    "return_pct": 0.0, "win_rate": None, "profit_factor": None, "max_drawdown": 0.0,
                    "max_drawdown_pct": 0.0})
        return out
    net = trades["net"]
    wins, losses = net[net > 0], net[net <= 0]
    eq = equity["equity"] if not equity.empty else pd.Series([capital])
    peak = eq.cummax()
    dd = eq - peak
    daily = daily_table(trades, equity, capital)
    dr = daily["net"] / daily["start_equity"] if not daily.empty else pd.Series(dtype=float)
    streak = mx = 0
    for v in net:
        streak = streak + 1 if v <= 0 else 0
        mx = max(mx, streak)
    dur = (pd.to_datetime(trades["exit_ts"]) - pd.to_datetime(trades["entry_ts"])).dt.total_seconds() / 60
    out.update({
        "trades": int(len(trades)),
        "wins": int(len(wins)), "losses": int(len(losses)),
        "win_rate": _r(len(wins) / len(trades) * 100),
        "gross": _r(trades["gross"].sum()), "charges": _r(trades["charges"].sum()), "net": _r(net.sum()),
        "ending_capital": _r(capital + net.sum()),
        "return_pct": _r(net.sum() / capital * 100),
        "avg_win": _r(wins.mean()) if len(wins) else 0.0,
        "avg_loss": _r(losses.mean()) if len(losses) else 0.0,
        "largest_win": _r(net.max()), "largest_loss": _r(net.min()),
        "profit_factor": _r(wins.sum() / -losses.sum()) if losses.sum() < 0 else None,
        "expectancy": _r(net.mean()),
        "max_drawdown": _r(dd.min()),
        "max_drawdown_pct": _r((dd / peak).min() * 100),
        "max_consecutive_losses": int(mx),
        "avg_trade_minutes": _r(dur.mean(), 1),
        "trading_days": int(len(daily)),
        "green_days": int((daily["net"] > 0).sum()) if not daily.empty else 0,
        "red_days": int((daily["net"] < 0).sum()) if not daily.empty else 0,
        "best_day": _r(daily["net"].max()) if not daily.empty else None,
        "worst_day": _r(daily["net"].min()) if not daily.empty else None,
        "sharpe": _r(dr.mean() / dr.std() * math.sqrt(252)) if len(dr) > 1 and dr.std() > 0 else None,
        "charges_pct_of_gross": _r(trades["charges"].sum() / abs(trades["gross"].sum()) * 100)
        if trades["gross"].sum() else None,
    })
    return out


def daily_table(trades: pd.DataFrame, equity: pd.DataFrame, capital: float) -> pd.DataFrame:
    """One row per trading day in the equity curve: net/gross/charges/trades/wins, per-session net, equity."""
    if equity.empty:
        return pd.DataFrame(columns=["date", "net", "gross", "charges", "trades", "wins", "start_equity", "end_equity"])
    eq = equity.copy()
    eq["date"] = eq["ts"].dt.date
    days = eq.groupby("date")["equity"].agg(["first", "last", "min", "max"]).reset_index()
    days["start_equity"] = days["last"].shift(fill_value=capital)
    t = trades.copy()
    if not t.empty:
        t["date"] = pd.to_datetime(t["exit_ts"]).dt.date
        g = t.groupby("date").agg(net=("net", "sum"), gross=("gross", "sum"), charges=("charges", "sum"),
                                  trades=("net", "size"), wins=("net", lambda s: int((s > 0).sum())))
        days = days.merge(g, on="date", how="left")
        if "session" in t:
            ps = t.pivot_table(index="date", columns="session", values="net", aggfunc="sum")
            ps.columns = [f"net_{c}" for c in ps.columns]
            days = days.merge(ps.reset_index(), on="date", how="left")
            pc = t.pivot_table(index="date", columns="session", values="net", aggfunc="size")
            pc.columns = [f"trades_{c}" for c in pc.columns]
            pw = t.assign(w=(t["net"] > 0).astype(int)).pivot_table(index="date", columns="session", values="w", aggfunc="sum")
            pw.columns = [f"wins_{c}" for c in pw.columns]
            pg = t.pivot_table(index="date", columns="session", values="charges", aggfunc="sum")
            pg.columns = [f"charges_{c}" for c in pg.columns]
            for extra in (pc, pw, pg):
                days = days.merge(extra.reset_index(), on="date", how="left")
    for c in ("net", "gross", "charges", "trades", "wins"):
        if c not in days:
            days[c] = 0
    days = days.fillna({c: 0 for c in days.columns
                        if c.split("_")[0] in ("net", "trades", "wins", "charges") or c == "gross"})
    days = days.rename(columns={"last": "end_equity", "min": "low_equity", "max": "high_equity"}).drop(columns=["first"])
    days["trades"] = days["trades"].astype(int)
    days["wins"] = days["wins"].astype(int)
    return days


def group_trades(trades: pd.DataFrame, by: str) -> list[dict]:
    if trades.empty or by not in trades:
        return []
    g = trades.groupby(by)
    out = []
    for k, d in g:
        w = d[d["net"] > 0]
        l_ = d[d["net"] <= 0]
        out.append({"key": str(k), "trades": int(len(d)), "net": _r(d["net"].sum()), "gross": _r(d["gross"].sum()),
                    "charges": _r(d["charges"].sum()), "win_rate": _r(len(w) / len(d) * 100),
                    "profit_factor": _r(w["net"].sum() / -l_["net"].sum()) if l_["net"].sum() < 0 else None,
                    "avg": _r(d["net"].mean())})
    return out


def drawdown_series(equity: pd.DataFrame) -> pd.DataFrame:
    e = equity["equity"]
    return pd.DataFrame({"ts": equity["ts"], "equity": e, "drawdown": e - e.cummax()})


def json_safe(df: pd.DataFrame) -> list[dict]:
    d = df.copy()
    for c in d.columns:
        if pd.api.types.is_datetime64_any_dtype(d[c]):
            d[c] = d[c].dt.strftime("%Y-%m-%dT%H:%M:%S")
        elif d[c].dtype == object:
            d[c] = d[c].map(lambda v: v.isoformat() if hasattr(v, "isoformat") else v)
    d = d.replace([np.inf, -np.inf], np.nan)
    return json_records(d)


def json_records(d: pd.DataFrame) -> list[dict]:
    recs = d.to_dict("records")
    for r in recs:
        for k, v in r.items():
            if isinstance(v, float) and math.isnan(v):
                r[k] = None
            elif isinstance(v, (np.integer,)):
                r[k] = int(v)
            elif isinstance(v, (np.floating,)):
                r[k] = None if math.isnan(v) else round(float(v), 2)
            elif isinstance(v, float):
                r[k] = round(v, 2)
    return recs
