#!/usr/bin/env python3
"""Compare two audit result workbooks (Python vs Next.js) cell by cell.
   python compare.py python_result.xlsx next_result.xlsx
Skips the run timestamp (Итоги!B1). Exit code 1 if anything differs."""
import datetime as dt
import sys

import openpyxl


def norm(v):
    if v == "":
        return None
    if isinstance(v, float) and v.is_integer():
        return int(v)
    if isinstance(v, dt.datetime):
        return v.replace(microsecond=0)
    return v


def rgb(cell):
    f = cell.fill
    if f is None or f.fill_type != "solid":
        return None
    return str(f.fgColor.rgb)[-6:].upper()


def widths(ws):
    """column number -> width; a <col min max> range counts for every column in it"""
    out = {}
    for d in ws.column_dimensions.values():
        if d.width and d.customWidth is not False:
            for c in range(d.min or 1, (d.max or d.min or 1) + 1):
                out[c] = d.width
    return out


def main(a, b):
    wa, wb = openpyxl.load_workbook(a), openpyxl.load_workbook(b)
    diffs = []
    if wa.sheetnames != wb.sheetnames:
        diffs.append(f"sheets: {wa.sheetnames} != {wb.sheetnames}")
    for name in wa.sheetnames:
        if name not in wb.sheetnames:
            continue
        sa, sb = wa[name], wb[name]
        rows = max(sa.max_row, sb.max_row)
        cols = max(sa.max_column, sb.max_column)
        for r in range(1, rows + 1):
            for c in range(1, cols + 1):
                ca, cb = sa.cell(r, c), sb.cell(r, c)
                where = f"{name}!{ca.coordinate}"
                if name == "Итоги" and (r, c) == (1, 2):
                    continue
                if norm(ca.value) != norm(cb.value):
                    diffs.append(f"{where}: {ca.value!r} != {cb.value!r}")
                if rgb(ca) != rgb(cb):
                    diffs.append(f"{where} fill: {rgb(ca)} != {rgb(cb)}")
                ha = ca.hyperlink.target if ca.hyperlink else None
                hb = cb.hyperlink.target if cb.hyperlink else None
                if ha != hb:
                    diffs.append(f"{where} link: {ha} != {hb}")
                if bool(ca.font and ca.font.b) != bool(cb.font and cb.font.b):
                    diffs.append(f"{where} bold differs")
        wa_, wb_ = widths(sa), widths(sb)
        for c in range(1, cols + 1):
            if abs((wa_.get(c) or 0) - (wb_.get(c) or 0)) > 0.01:
                L = openpyxl.utils.get_column_letter(c)
                diffs.append(f"{name} column {L} width: {wa_.get(c)} != {wb_.get(c)}")
        if (sa.freeze_panes or None) != (sb.freeze_panes or None):
            diffs.append(f"{name} freeze: {sa.freeze_panes} != {sb.freeze_panes}")
        if (sa.auto_filter.ref or None) != (sb.auto_filter.ref or None):
            diffs.append(f"{name} filter: {sa.auto_filter.ref} != {sb.auto_filter.ref}")
    for d in diffs[:200]:
        print(d)
    print(f"{len(diffs)} difference(s)" + (" — identical" if not diffs else ""))
    return 1 if diffs else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
