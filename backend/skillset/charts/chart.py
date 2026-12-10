"""Emplio's chart maker: clean, on-brand charts as a picture (PNG) and SVG, for slides, documents, sheets and chat.

    import sys; sys.path.insert(0, "/work/emplio/skillset/charts")
    from chart import chart
    chart("column", ["Apr", "May", "Jun"], {"Fees": [120000, 145000, 98000]},
          title="June fees fell by a third", unit="inr", out="/work/out/fees-by-month")

or from a JSON file with the same fields: python3 chart.py spec.json
Prints the files it made and any problem worth fixing. Needs matplotlib (installed on first use).
"""
from __future__ import annotations

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "_kit"))
import kit  # noqa: E402

KINDS = ("column", "bar", "line", "area", "stacked", "donut")
GREY = "#B8B5AE"


# ---------------------------------------------------------------- numbers

def indian(n: float, decimals: int = 0) -> str:
    """1234567 -> 12,34,567 (lakh grouping)."""
    neg = n < 0
    s = f"{abs(n):.{decimals}f}"
    whole, _, frac = s.partition(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups + [tail])
    return ("-" if neg else "") + whole + ("." + frac if frac else "")


def short(n: float, unit: str = "", scale: float | None = None) -> str:
    """A number for an axis or a label, short: ₹1.2 Cr, ₹45 L, ₹12,500, 3.4k, 12%.
    scale: the axis's largest value, so every tick on one axis uses the same unit (₹0.8 L, not ₹80,000 beside ₹1.2 L)."""
    if unit == "pct":
        return f"{n * 100:.0f}%" if abs(n) <= 1.5 else f"{n:.0f}%"
    a = abs(scale) if scale else abs(n)
    if n == 0 and scale:
        return {"inr": "₹0", "usd": "$0", "eur": "€0", "gbp": "£0"}.get(unit, "0")
    if unit == "inr":
        if a >= 1e7:
            return f"₹{n / 1e7:.1f} Cr".replace(".0 ", " ")
        if a >= 1e5:
            return f"₹{n / 1e5:.1f} L".replace(".0 ", " ")
        return "₹" + indian(n)
    if scale:
        for div, suf in ((1e9, "B"), (1e6, "M"), (1e3, "k")):
            if a >= div:
                sym = {"usd": "$", "eur": "€", "gbp": "£"}.get(unit, "")
                return f"{sym}{n / div:.1f}{suf}".replace(".0" + suf, suf)
        n_abs = abs(n)
        a = n_abs
    sym = {"usd": "$", "eur": "€", "gbp": "£"}.get(unit, "")
    for div, suf in ((1e9, "B"), (1e6, "M"), (1e3, "k")):
        if a >= div:
            return f"{sym}{n / div:.1f}{suf}".replace(".0" + suf, suf)
    return f"{sym}{n:,.0f}" if a >= 10 or n == int(n) else f"{sym}{n:.1f}"


# ---------------------------------------------------------------- colours

def palette(brand: dict, n: int, highlight=None) -> list:
    """Series colours: the brand colour first, then steps away from it; with highlight, the rest go grey."""
    primary = kit.rgb(brand.get("primary") or kit.DEFAULT_BRAND["primary"])
    accent = kit.rgb(brand["accent"]) if brand.get("accent") else None
    steps = [primary] + ([accent] if accent else [])
    t = 0.38
    while len(steps) < n:
        # lighter and darker in turn, never past 80% of the way (more than ~8 series is a problem anyway)
        steps.append(kit.mix(primary, (255, 255, 255), min(t, 0.8)) if len(steps) % 2 else kit.mix(primary, (20, 20, 20), min(t * 0.8, 0.8)))
        t += 0.16
    cols = ["#%02X%02X%02X" % c for c in steps[:n]]
    return cols


def _fonts(brand: dict):
    """The brand's fonts (the kit's files) taught to matplotlib; the fallback font covers ₹."""
    from matplotlib import font_manager
    names = []
    for fam in (brand.get("body font") or "DM Sans", "Noto Sans"):
        for b in (False, True):
            p = kit.font_file(fam, bold=b)
            if p and os.path.exists(p):
                font_manager.fontManager.addfont(p)
        p = kit.font_file(fam)
        if p and os.path.exists(p):
            names.append(font_manager.FontProperties(fname=p).get_name())
    return names or ["DejaVu Sans"]


# ---------------------------------------------------------------- the chart

def chart(kind: str, labels: list, series: dict, *, title: str = "", subtitle: str = "", unit: str = "",
          source: str = "", highlight=None, out: str = "/work/out/chart", size=(1600, 900), brand="auto",
          values: bool | None = None, dark: bool = False, sort: bool | None = None) -> dict:
    """kind: column, bar, line, area, stacked, donut. labels: the categories or dates, in order.
    series: {"name": [values...]} (one or more, same length as labels). title: the message ("Fees up 20% since April").
    unit: inr, usd, eur, gbp, pct or "". highlight: a label (or list) to colour, the rest grey (column/bar/donut).
    values: print each value on its bar/slice (default: on when it reads cleanly). Returns {png, svg, problems}."""
    mpl = kit.ensure("matplotlib")
    mpl.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.ticker import FuncFormatter

    if kind not in KINDS:
        raise SystemExit(f"kind must be one of {', '.join(KINDS)}, not {kind!r}")
    labels = [str(l) for l in labels]
    series = {str(k): [float(v) if v is not None else float("nan") for v in vs] for k, vs in series.items()}
    problems = _problems(kind, labels, series, title)
    for name, vs in series.items():
        if len(vs) != len(labels):
            raise SystemExit(f"series {name!r} has {len(vs)} values for {len(labels)} labels")
    # categories read best biggest first; a bar chart of one series is sorted unless told not to
    if (sort or (sort is None and kind == "bar")) and len(series) == 1:
        (only,) = series
        order = sorted(range(len(labels)), key=lambda i: -(series[only][i] if series[only][i] == series[only][i] else float("-inf")))
        labels = [labels[i] for i in order]
        series = {only: [series[only][i] for i in order]}

    b = kit.load_brand(None if brand == "auto" else brand)
    bg = "#1A1A1A" if dark else (b.get("background") or "#FFFFFF")
    ink = "#F2F1EE" if dark else (b.get("text") or "#1A1A1A")
    muted = kit.mix(kit.rgb(ink), kit.rgb(bg), 0.45)
    muted = "#%02X%02X%02X" % muted
    grid = "#%02X%02X%02X" % kit.mix(kit.rgb(ink), kit.rgb(bg), 0.88)
    fams = _fonts(b)
    plt.rcParams.update({"font.family": fams, "font.size": 15, "text.color": ink, "axes.labelcolor": muted,
                         "xtick.color": muted, "ytick.color": muted, "svg.fonttype": "none"})

    w, h = size
    fig = plt.figure(figsize=(w / 100, h / 100), dpi=100, facecolor=bg)
    top = 0.80 if subtitle else 0.84
    ax = fig.add_axes([0.07, 0.14 if source else 0.10, 0.88, top - (0.14 if source else 0.10)], facecolor=bg)
    names = list(series)
    cols = palette(b, len(names))
    hl = {str(x) for x in ([highlight] if isinstance(highlight, (str, int, float)) else (highlight or []))}
    n = len(labels)
    top_v = max((abs(v) for vs in series.values() for v in vs if v == v), default=0)
    fmt = FuncFormatter(lambda v, _: short(v, unit, scale=top_v))
    if kind == "bar":  # room on the left for the longest category name
        longest = max((kit.width(l, kit.Style(family=b.get("body font") or "DM Sans", size=15)) for l in labels), default=0)
        left = min(0.42, 0.04 + (longest * 1.4 + 20) / w)
        box = ax.get_position()
        ax.set_position([left, box.y0, 0.95 - left, box.height])

    for s in ("top", "right", "left"):
        ax.spines[s].set_visible(False)
    ax.spines["bottom"].set_color(grid)
    ax.tick_params(length=0, pad=8)

    if kind in ("column", "stacked", "bar"):
        import numpy as np
        x = np.arange(n)
        horizontal = kind == "bar"
        k = len(names) if kind != "stacked" else 1
        width = 0.72 / k
        base = np.zeros(n)
        for i, name in enumerate(names):
            vs = np.array(series[name])
            colors = cols[i] if not hl else [cols[0] if l in hl else GREY for l in labels]
            off = 0 if kind == "stacked" else (i - (k - 1) / 2) * width
            if horizontal:
                bars = ax.barh(x + off, vs, height=width, color=colors, left=base if kind == "stacked" else None, label=name, zorder=2)
            else:
                bars = ax.bar(x + off, vs, width=width, color=colors, bottom=base if kind == "stacked" else None, label=name, zorder=2)
            show = values if values is not None else (n * k <= 14 and kind != "stacked")
            if show:
                ax.bar_label(bars, labels=[short(v, unit) for v in vs], padding=6, fontsize=13, color=ink)
            if kind == "stacked":
                base = base + np.nan_to_num(vs)
        if horizontal:
            ax.set_yticks(x, labels)
            ax.invert_yaxis()
            ax.xaxis.set_major_formatter(fmt)
            ax.grid(axis="x", color=grid, zorder=0)
            ax.spines["bottom"].set_visible(False)
            ax.spines["left"].set_visible(True)
            ax.spines["left"].set_color(grid)
            if values is not False and (values or n * k <= 14):
                ax.set_xticks([])
        else:
            ax.set_xticks(x, labels)
            ax.yaxis.set_major_formatter(fmt)
            ax.grid(axis="y", color=grid, zorder=0)
            if kind == "column" and (values or (values is None and n * k <= 14)):
                ax.set_yticks([])  # every bar is labelled: an axis would only repeat it
                ax.grid(False)
            if any(len(l) > 9 for l in labels) and n > 6:
                plt.setp(ax.get_xticklabels(), rotation=30, ha="right")
        if len(names) > 1:
            ax.legend(frameon=False, loc="upper left", bbox_to_anchor=(0, 1.08), ncol=min(len(names), 4), fontsize=13, labelcolor=ink)

    elif kind in ("line", "area"):
        for i, name in enumerate(names):
            vs = series[name]
            c = cols[i] if not hl or name in hl else GREY
            ax.plot(range(n), vs, color=c, linewidth=3, solid_capstyle="round", zorder=3)
            if kind == "area":
                ax.fill_between(range(n), vs, color=c, alpha=0.12, zorder=2)
            # a direct label at the line's end instead of a legend
            last = max((j for j, v in enumerate(vs) if v == v), default=None)
            if last is not None:
                ax.scatter([last], [vs[last]], color=c, s=40, zorder=4)
                tag = (name + "  " if len(names) > 1 else "") + short(vs[last], unit)
                ax.annotate(tag, (last, vs[last]), xytext=(10, 0), textcoords="offset points", va="center", fontsize=13, color=c, fontweight="bold")
        step = max(1, n // 8)
        ax.set_xticks(range(0, n, step), labels[::step])
        ax.yaxis.set_major_formatter(fmt)
        ax.grid(axis="y", color=grid, zorder=0)
        ax.set_xlim(-0.3, n - 1 + max(1.2, n * 0.12))
        if kind == "area" or min(min(v for v in vs if v == v) for vs in series.values()) >= 0:
            ax.set_ylim(bottom=0)

    else:  # donut
        vs = series[names[0]]
        colors = [cols[0] if l in hl else GREY for l in labels] if hl else palette(b, n)
        total = sum(v for v in vs if v == v)
        wedges, _ = ax.pie(vs, colors=colors, startangle=90, counterclock=False,
                           wedgeprops={"width": 0.36, "edgecolor": bg, "linewidth": 3})
        ax.set_aspect("equal")
        ax.text(0, 0.06, short(total, unit), ha="center", va="center", fontsize=30, fontweight="bold", color=ink)
        ax.text(0, -0.16, "total", ha="center", va="center", fontsize=14, color=muted)
        for wdg, l, v in zip(wedges, labels, vs):
            import math
            ang = math.radians((wdg.theta1 + wdg.theta2) / 2)
            x, y = math.cos(ang), math.sin(ang)
            ax.annotate(f"{l}  {v / total:.0%}" if total else l, (0.82 * x, 0.82 * y), xytext=(1.25 * x, 1.18 * y),
                        ha="left" if x >= 0 else "right", va="center", fontsize=13, color=ink,
                        arrowprops={"arrowstyle": "-", "color": grid, "lw": 1})

    if title:
        fig.text(0.07, 0.93, title, fontsize=26, fontweight="bold", color=ink, va="center")
    if subtitle:
        fig.text(0.07, 0.875, subtitle, fontsize=16, color=muted, va="center")
    if source:
        fig.text(0.07, 0.035, "Source: " + source if not source.lower().startswith("source") else source, fontsize=12, color=muted)

    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    png, svg = out + ".png", out + ".svg"
    fig.savefig(png, dpi=100, facecolor=bg)
    fig.savefig(svg, facecolor=bg)
    plt.close(fig)
    return {"png": png, "svg": svg, "problems": problems}


def _problems(kind, labels, series, title) -> list:
    p = []
    n, k = len(labels), len(series)
    if not title:
        p.append("No title: say the message (\"Fees up 20% since April\"), not the topic (\"Fees\").")
    elif len(title) > 70:
        p.append(f"Title is {len(title)} characters: keep it under 70.")
    if kind == "donut":
        if k > 1:
            p.append("A donut shows one series: use stacked or column for more.")
        if n > 6:
            p.append(f"{n} slices: a donut reads up to 6. Use bar (sorted), or group the small ones as Other.")
        if any(v < 0 for vs in series.values() for v in vs if v == v):
            p.append("Negative values can't be slices: use column.")
    if kind in ("line", "area") and k > 5:
        p.append(f"{k} lines are a tangle: show up to 5, or highlight one and grey the rest.")
    if kind == "column" and n > 12:
        p.append(f"{n} columns: use line for a series over time, or bar for many categories.")
    if kind == "column" and any(len(l) > 14 for l in labels):
        p.append("Long category names: bar (horizontal) reads them without tilting.")
    if kind in ("column", "bar", "stacked") and k > 4:
        p.append(f"{k} series side by side: keep it to 4, or split into small charts.")
    return p


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return
    if argv[0] == "--selftest":
        assert indian(1234567) == "12,34,567" and indian(999) == "999" and indian(100000) == "1,00,000"
        assert short(4500000, "inr") == "₹45 L" and short(12500000, "inr") == "₹1.2 Cr" and short(0.25, "pct") == "25%"
        assert short(80000, "inr", scale=160000) == "₹0.8 L" and short(0, "inr", scale=5) == "₹0"
        assert len(_problems("donut", list("ABCDEFG"), {"a": [1] * 7, "b": [1] * 7}, "")) == 3
        print("ok")
        return
    spec = json.load(open(argv[0], encoding="utf-8"))
    kind = spec.pop("kind")
    labels = spec.pop("labels")
    series = spec.pop("series")
    if "size" in spec:
        spec["size"] = tuple(spec["size"])
    r = chart(kind, labels, series, **spec)
    print(f"Made {r['png']} and {r['svg']}")
    for x in r["problems"]:
        print("PROBLEM:", x)
    print("Look at it: emplio view " + r["png"])


if __name__ == "__main__":
    main(sys.argv[1:])
