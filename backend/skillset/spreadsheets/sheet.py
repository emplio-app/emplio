"""Spreadsheets: read messy sheets, write clean ones, check formulas.

    python3 sheet.py inspect file.xlsx            every sheet: size, header row, column types, formulas, merged cells, errors
    python3 sheet.py check file.xlsx              recalculate (when LibreOffice is here) and list every #REF!, #DIV/0!, #NAME? ...

Book and build, below, are kept only for tools businesses saved before Dec 30, 2026; new sheets are written with openpyxl.
From Python:
    import sys; sys.path.insert(0, "/work/emplio/skillset/spreadsheets")
    from sheet import Book
    b = Book()                                       # brand colours from company/knowledge/brand.md
    s = b.table("Fees", ["Client", "Form", "Due", "Fee"], rows, formats={"Due": "date", "Fee": "inr"}, total=["Fee"])
    b.chart("Fees", "bar", x="Client", y="Fee", title="Fee by client")
    b.save("/work/out/fees.xlsx")

Formats: text, int, number (1,234.5), money (1,234.00), inr (Indian grouping: 1,23,456), usd, eur, gbp, pct (0.25 -> 25%), date, datetime.
Totals are real formulas (=SUM), so the sheet stays live when someone edits it.
"""
from __future__ import annotations

import datetime
import json
import os
import re
import shutil
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_kit"))
import kit  # noqa: E402

FORMATS = {
    "text": "@", "int": "#,##0", "number": "#,##0.##", "money": "#,##0.00",
    "inr": '[>=10000000]"₹"##\,##\,##\,##0;[>=100000]"₹"##\,##\,##0;"₹"#,##0',
    "usd": '"$"#,##0.00', "eur": '"€"#,##0.00', "gbp": '"£"#,##0.00',
    "pct": "0.0%", "date": "dd mmm yyyy", "datetime": "dd mmm yyyy hh:mm",
}
ERRORS = ("#REF!", "#DIV/0!", "#NAME?", "#VALUE!", "#N/A", "#NUM!", "#NULL!", "#SPILL!", "#CALC!")


def _xl():
    kit.ensure("openpyxl")
    import openpyxl
    return openpyxl


class Book:
    def __init__(self, brand="auto"):
        xl = _xl()
        self.wb = xl.Workbook()
        self.wb.remove(self.wb.active)
        b = kit.load_brand(brand)
        self.P = kit.rgb(b.get("primary") or "#1F4E79")
        self.font = "Calibri"  # what every spreadsheet app has; brand fonts don't travel in sheets
        self.tables: dict = {}

    def table(self, name, columns, rows, formats=None, total=None, widths=None, note=None, freeze=True, start_row=1):
        """A sheet with a styled header, number formats, filters, frozen header and optional total row of formulas."""
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
        from openpyxl.utils import get_column_letter
        ws = self.wb.create_sheet(_sheet_name(name))
        formats = formats or {}
        r0 = start_row
        if note:
            ws.cell(row=r0, column=1, value=note).font = Font(name=self.font, italic=True, color="666666")
            r0 += 2
        head_fill = PatternFill("solid", fgColor=kit.hexs(kit.mix(self.P, (255, 255, 255), 0.88)))
        line = Side(style="thin", color=kit.hexs(kit.mix(self.P, (0, 0, 0), 0.2)))
        for j, c in enumerate(columns, 1):
            cell = ws.cell(row=r0, column=j, value=c)
            cell.font = Font(name=self.font, bold=True, color="1A1A1A")
            cell.fill = head_fill
            cell.border = Border(bottom=line)
            cell.alignment = Alignment(vertical="center", wrap_text=True, horizontal="right" if _numeric(formats.get(c)) else "left")
        ws.row_dimensions[r0].height = 22
        for i, row in enumerate(rows, r0 + 1):
            vals = [row.get(c) for c in columns] if isinstance(row, dict) else list(row)
            for j, c in enumerate(columns, 1):
                v = vals[j - 1] if j - 1 < len(vals) else None
                v = _coerce(v, formats.get(c))
                cell = ws.cell(row=i, column=j, value=v)
                cell.font = Font(name=self.font)
                f = formats.get(c)
                if f:
                    cell.number_format = FORMATS.get(f, f)
        last = r0 + len(rows)
        if total:
            tr = last + 1
            top = Side(style="thin", color="1A1A1A")
            for j, c in enumerate(columns, 1):
                cell = ws.cell(row=tr, column=j)
                cell.border = Border(top=top)
                cell.font = Font(name=self.font, bold=True)
                if j == 1:
                    cell.value = "Total"
                if c in total:
                    L = get_column_letter(j)
                    cell.value = f"=SUBTOTAL(109,{L}{r0 + 1}:{L}{last})"  # ignores rows hidden by a filter
                    cell.number_format = FORMATS.get(formats.get(c), formats.get(c) or "#,##0.##")
        if rows:
            ws.auto_filter.ref = f"A{r0}:{get_column_letter(len(columns))}{last}"
        if freeze:
            ws.freeze_panes = ws.cell(row=r0 + 1, column=1)
        for j, c in enumerate(columns, 1):
            if widths and c in widths:
                w = widths[c]
            else:
                sample = [str(c)] + [_shown(r.get(c) if isinstance(r, dict) else (r[j - 1] if j - 1 < len(r) else ""), formats.get(c)) for r in rows[:300]]
                w = min(max(len(s) for s in sample) * 1.1 + 3, 60)
            ws.column_dimensions[get_column_letter(j)].width = max(w, 8)
        ws.sheet_view.showGridLines = True
        self.tables[ws.title] = dict(columns=list(columns), r0=r0, last=last)
        return ws

    def chart(self, sheet, kind, x, y, title=None, anchor=None):
        """A native Excel chart (bar, column, line, pie) from a table's columns. y: one column name or a list."""
        from openpyxl.chart import BarChart, LineChart, PieChart, Reference
        ws = self.wb[_sheet_name(sheet)]
        t = self.tables[ws.title]
        ys = [y] if isinstance(y, str) else list(y)
        xi = t["columns"].index(x) + 1
        ch = {"bar": BarChart, "column": BarChart, "line": LineChart, "pie": PieChart}[kind]()
        if kind == "bar":
            ch.type = "bar"
        elif kind == "column":
            ch.type = "col"
        ch.title = title
        ch.style = 2
        ch.height, ch.width = 8, 16
        for yy in ys:
            yi = t["columns"].index(yy) + 1
            ch.add_data(Reference(ws, min_col=yi, min_row=t["r0"], max_row=t["last"]), titles_from_data=True)
        ch.set_categories(Reference(ws, min_col=xi, min_row=t["r0"] + 1, max_row=t["last"]))
        colors = [kit.hexs(self.P), kit.hexs(kit.mix(self.P, (255, 255, 255), 0.45)), "8A8A8A", "C9A227"]
        if kind != "pie":
            for k, s in enumerate(ch.series):
                s.graphicalProperties.solidFill = colors[k % len(colors)]
                s.graphicalProperties.line.solidFill = colors[k % len(colors)]
            if len(ys) == 1:
                ch.legend = None
        ws.add_chart(ch, anchor or f"{_col(len(t['columns']) + 2)}{t['r0']}")
        return ch

    def save(self, path):
        if not path.endswith((".xlsx", ".xlsm")):
            path += ".xlsx"
        os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
        self.wb.save(path)
        print("Saved: " + path)
        r = check(path, quiet=True)
        if r["errors"]:
            print("Formula errors:\n- " + "\n- ".join(r["errors"][:20]))
        return path


def _col(n):
    from openpyxl.utils import get_column_letter
    return get_column_letter(n)


def _sheet_name(n):
    return re.sub(r"[\[\]:*?/\\]", "-", str(n))[:31] or "Sheet"


def _numeric(f):
    return f in ("int", "number", "money", "inr", "usd", "eur", "gbp", "pct") or (f and any(ch in f for ch in "0#"))


def _coerce(v, f):
    """Numbers as numbers and dates as dates, so they sort and add up; '₹1,23,456' -> 123456."""
    if v is None or v == "":
        return None
    if isinstance(v, str) and f and f.startswith("=") is False and v.startswith("="):
        return v
    if isinstance(v, str) and v.startswith("="):
        return v
    if f in ("int", "number", "money", "inr", "usd", "eur", "gbp", "pct") and isinstance(v, str):
        s = re.sub(r"[₹$€£,\s]", "", v)
        pct = s.endswith("%")
        s = s.rstrip("%")
        neg = s.startswith("(") and s.endswith(")")
        s = s.strip("()")
        try:
            n = float(s)
            n = -n if neg else n
            n = n / 100 if pct else n
            return int(n) if f == "int" else n
        except ValueError:
            return v
    if f in ("date", "datetime") and isinstance(v, str):
        for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d %b %Y", "%d %B %Y", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M"):
            try:
                d = datetime.datetime.strptime(v.strip(), fmt)
                return d.date() if f == "date" else d
            except ValueError:
                pass
    return v


def _shown(v, f):
    if v is None:
        return ""
    if f in ("money", "usd", "eur", "gbp", "inr") and isinstance(v, (int, float)):
        return f"{v:,.2f}" + "  "
    if f == "date":
        return "00 Mmm 0000"
    return str(v)


# ------------------------------------------------------------------ reading

def inspect(path, rows=5) -> str:
    """A plain report of what is in a workbook, to read before touching it."""
    out = []
    if path.lower().endswith((".csv", ".tsv")):
        import csv
        with open(path, newline="", encoding="utf-8-sig") as f:
            sample = f.read(4096)
            f.seek(0)
            dialect = csv.Sniffer().sniff(sample) if sample else csv.excel
            data = list(csv.reader(f, dialect))
        out.append(f"{os.path.basename(path)}: {len(data)} rows x {max((len(r) for r in data), default=0)} columns, separator {dialect.delimiter!r}")
        for r in data[: rows + 1]:
            out.append("  " + " | ".join(r))
        return "\n".join(out)
    xl = _xl()
    wb = xl.load_workbook(path, data_only=False)
    try:
        wbv = xl.load_workbook(path, data_only=True)
    except Exception:
        wbv = None
    for ws in wb.worksheets:
        dims = ws.calculate_dimension()
        out.append(f"\n== {ws.title} ({ws.sheet_state}) {dims}: {ws.max_row} rows x {ws.max_column} columns")
        if ws.merged_cells.ranges:
            out.append(f"   merged cells: {', '.join(str(r) for r in list(ws.merged_cells.ranges)[:12])}" + (" ..." if len(ws.merged_cells.ranges) > 12 else ""))
        hdr = _header_row(ws)
        out.append(f"   header looks like row {hdr}" if hdr else "   no clear header row")
        formulas, errors, cached_missing = 0, [], 0
        vs = wbv[ws.title] if wbv else None
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str) and c.value.startswith("="):
                    formulas += 1
                    if vs is not None and vs[c.coordinate].value is None:
                        cached_missing += 1
                v = vs[c.coordinate].value if vs is not None else c.value
                if isinstance(v, str) and v.strip() in ERRORS:
                    errors.append(f"{c.coordinate} {v}")
        if formulas:
            out.append(f"   {formulas} formulas" + (f" ({cached_missing} never calculated: values show only after opening in Excel or running check)" if cached_missing else ""))
        if errors:
            out.append(f"   ERRORS: {', '.join(errors[:15])}")
        if hdr:
            heads = [ws.cell(row=hdr, column=j).value for j in range(1, ws.max_column + 1)]
            for j, h in enumerate(heads, 1):
                vals = [ws.cell(row=i, column=j).value for i in range(hdr + 1, min(ws.max_row, hdr + 200) + 1)]
                vals = [v for v in vals if v not in (None, "")]
                if not vals and h is None:
                    continue
                kinds = sorted({type(v).__name__ for v in vals})
                ex = ", ".join((v.strftime("%Y-%m-%d") if hasattr(v, "strftime") else repr(v))[:28] for v in vals[:3])
                out.append(f"   {_col(j)} {h!r}: {len(vals)} filled, {'/'.join(kinds) or 'empty'}; e.g. {ex}")
        out.append("   first rows:")
        for r in ws.iter_rows(min_row=1, max_row=min(ws.max_row, (hdr or 1) + rows), values_only=True):
            out.append("     " + " | ".join("" if v is None else str(v)[:18] for v in r[:12]))
    return "\n".join(out).strip()


def _header_row(ws):
    """The first row in the top 15 that is mostly short text, followed by a row with data."""
    for i in range(1, min(ws.max_row, 15) + 1):
        vals = [ws.cell(row=i, column=j).value for j in range(1, min(ws.max_column, 40) + 1)]
        filled = [v for v in vals if v not in (None, "")]
        if len(filled) >= max(2, 0.5 * len([v for v in vals if v is not None] or [0])) and all(isinstance(v, str) and len(v) < 60 for v in filled):
            nxt = [ws.cell(row=i + 1, column=j).value for j in range(1, min(ws.max_column, 40) + 1)]
            if any(v not in (None, "") for v in nxt):
                return i
    return None


def read(path, sheet=None, header=None):
    """Rows as dicts from the header row (found automatically), skipping empty rows."""
    xl = _xl()
    wb = xl.load_workbook(path, data_only=True, read_only=False)
    ws = wb[sheet] if sheet else wb.worksheets[0]
    h = header or _header_row(ws) or 1
    heads = [str(ws.cell(row=h, column=j).value or f"col{j}").strip() for j in range(1, ws.max_column + 1)]
    out = []
    for r in ws.iter_rows(min_row=h + 1, values_only=True):
        if all(v in (None, "") for v in r):
            continue
        out.append(dict(zip(heads, r)))
    return out


# ------------------------------------------------------------------ checking

def soffice():
    for p in ("soffice", "libreoffice", "/usr/bin/soffice", "/opt/homebrew/bin/soffice", "/Applications/LibreOffice.app/Contents/MacOS/soffice"):
        w = shutil.which(p) or (p if os.path.exists(p) else None)
        if w:
            return w
    return None


def recalc(path) -> str | None:
    """Open and save with LibreOffice so every formula has a value. Returns the recalculated copy's path."""
    so = soffice()
    if not so:
        return None
    out = os.path.join(kit.ROOT, "tmp", "recalc")
    os.makedirs(out, exist_ok=True)
    try:
        subprocess.run([so, "--headless", "--calc", "--convert-to", "xlsx", "--outdir", out, path], capture_output=True, timeout=180,
                       env={**os.environ, "HOME": os.environ.get("HOME", "/tmp")})
    except Exception:
        return None
    p = os.path.join(out, os.path.splitext(os.path.basename(path))[0] + ".xlsx")
    return p if os.path.exists(p) else None


def check(path, quiet=False) -> dict:
    """Every formula error in the workbook, after recalculating when possible."""
    xl = _xl()
    calc = recalc(path)
    wbv = xl.load_workbook(calc or path, data_only=True)
    wbf = xl.load_workbook(path, data_only=False)
    errors, never = [], 0
    for ws in wbf.worksheets:
        vs = wbv[ws.title] if ws.title in wbv.sheetnames else None
        for row in ws.iter_rows():
            for c in row:
                v = vs[c.coordinate].value if vs is not None else None
                if isinstance(v, str) and v.strip() in ERRORS:
                    errors.append(f"{ws.title}!{c.coordinate} {v.strip()}  ({c.value})")
                elif isinstance(c.value, str) and c.value.startswith("=") and v is None:
                    never += 1
    r = {"errors": errors, "recalculated": bool(calc), "uncalculated": never}
    if not quiet:
        print(f"{len(errors)} formula errors" + (" (recalculated with LibreOffice)" if calc else " (not recalculated: LibreOffice isn't here, so only values saved by Excel are checked)"))
        for e in errors[:50]:
            print("- " + e)
        if never and not calc:
            print(f"{never} formulas have no saved value yet; Excel calculates them on open.")
    return r


def from_json(spec, out):
    b = Book(spec.get("brand", "auto"))
    for t in spec["sheets"]:
        b.table(t["name"], t["columns"], t["rows"], t.get("formats"), t.get("total"), t.get("widths"), t.get("note"))
        for ch in t.get("charts", []):
            b.chart(t["name"], ch.get("kind", "column"), ch["x"], ch["y"], ch.get("title"))
    return b.save(out)


def main(argv):
    if len(argv) >= 2 and argv[0] == "inspect":
        print(inspect(argv[1]))
        return 0
    if len(argv) >= 2 and argv[0] == "check":
        return 1 if check(argv[1])["errors"] else 0
    if len(argv) >= 2 and argv[0] == "build":
        out = argv[argv.index("--out") + 1] if "--out" in argv else os.path.join(kit.ROOT, "out", os.path.splitext(os.path.basename(argv[1]))[0] + ".xlsx")
        from_json(json.load(open(argv[1], encoding="utf-8")), out)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
