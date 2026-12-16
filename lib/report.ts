/**
 * Reading the operators' Excel report and finding its phone / date / operator
 * columns. Port of the "excel" part of audit.py.
 */
import ExcelJS from "exceljs";
import {
  AuditStop, CellDate, type CellValue, DAY_MS, columnIndex, columnLetter, filled, makeDateTime,
  parts, pyReprList, pyStr,
} from "./py";
import { normDigits } from "./recordings";

export const PHONE_HDR = /тел|номер|phone|tel|raqam|nomer|mobile|моб/iu;
export const DATE_HDR = /дата|date|sana|день|kun|время|time|vaqt/iu;
export const OPER_HDR = /оператор|operator|агент|agent|интервьюер|interviewer|сотрудник|xodim/iu;
export const END_HDR = /конец|оконч|заверш|end|finish|tugat|tugash|yakun/iu;

/** Last 9 digits of a phone number in a cell ("" if it has fewer digits). */
export function normPhone(v: CellValue | undefined): string {
  if (v === null || v === undefined) return "";
  return normDigits(pyStr(v));
}

// 11.09.2026 14:19:25 | 11-09-2026 14:19 | 2026-09-11T14:19:25 | 2026.09.11 | 11/09/26 ...
const TEXT_DATE = /^\s*(\d{1,4})[.\-/](\d{1,2})[.\-/](\d{2,4})(?:[\sT,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\.\d+)?)?\s*$/;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** A cell as a naive datetime (ms), or null if it is not a date. */
export function parseCellDate(v: CellValue | undefined): number | null {
  if (v instanceof CellDate) return v.ms;
  if (typeof v === "number" && v > 40000 && v < 60000) {     // Excel serial date
    // timedelta(days=float) keeps microseconds; strftime truncates them
    return EXCEL_EPOCH + Math.floor(Math.round(v * DAY_MS * 1000) / 1000);
  }
  if (typeof v === "string") {
    const m = TEXT_DATE.exec(v);
    if (!m) return null;
    const a = m[1];
    const b = parseInt(m[2], 10);
    const c = m[3];
    let y: number, mo: number, d: number;
    if (a.length === 4) {                 // year first: 2026-09-11 / 2026.09.11
      [y, mo, d] = [parseInt(a, 10), b, parseInt(c, 10)];
    } else {                              // day first: 11.09.2026 / 11-09-2026 / 11/09/26
      [d, mo, y] = [parseInt(a, 10), b, parseInt(c, 10)];
      if (mo > 12 && d <= 12) [d, mo] = [mo, d];   // 09/21/2026 (month first)
    }
    if (y < 100) y += 2000;
    const [hh, mm, ss] = [m[4], m[5], m[6]].map((x) => (x ? parseInt(x, 10) : 0));
    return makeDateTime(y, mo, d, hh, mm, ss);
  }
  return null;
}

export function dateRatio(rows: CellValue[][], i: number): number {
  const vals = rows.slice(0, 300).filter((r) => i < r.length && filled(r[i])).map((r) => r[i]);
  return vals.length ? vals.filter((v) => parseCellDate(v) !== null).length / vals.length : 0;
}

/**
 * +1 if column b looks like the finish date of column a (b >= a, within 60 days),
 * -1 if it is the other way round, 0 if the two columns are not a start/finish pair.
 */
export function periodDirection(rows: CellValue[][], a: number, b: number): number {
  const head = rows.slice(0, 500);
  const pairs = head.map((r) => [parseCellDate(r[a]), parseCellDate(r[b])] as const)
    .filter((p): p is readonly [number, number] => p[0] !== null && p[1] !== null);
  if (pairs.length < Math.max(1, 0.5 * head.length)) return 0;
  for (const [sign, p, q] of [[1, 0, 1], [-1, 1, 0]] as const) {
    const ok = pairs.filter((t) => t[q] - t[p] >= 0 && t[q] - t[p] <= 60 * DAY_MS).length;
    if (ok >= 0.9 * pairs.length) return sign;
  }
  return 0;
}

/** Second date column = when the interview was finished (the start date is startI). */
export function findEndCol(headers: string[], rows: CellValue[][], startI: number, skip: Set<number | null>): number | null {
  const cands = headers.map((_, i) => i).filter((i) => i !== startI && !skip.has(i)
    && (dateRatio(rows, i) >= 0.8 || (dateRatio(rows, i) >= 0.5 && (DATE_HDR.test(headers[i]) || END_HDR.test(headers[i])))));
  cands.sort((x, y) => Number(!END_HDR.test(headers[x])) - Number(!END_HDR.test(headers[y])) || x - y);
  for (const i of cands) if (periodDirection(rows, startI, i)) return i;
  return null;
}

export function findCol(headers: string[], wanted: string | undefined, pattern: RegExp,
  rows: CellValue[][], check: (v: CellValue) => boolean): number | null {
  if (wanted) {
    if (/^[A-Za-z]{1,3}$/.test(wanted) && !headers.includes(wanted)) return columnIndex(wanted.toUpperCase()) - 1;
    const w = wanted.trim().toLowerCase();
    const hit = headers.findIndex((h) => h.trim().toLowerCase() === w);
    if (hit >= 0) return hit;
    throw new AuditStop(`Столбец «${wanted}» не найден. Столбцы: ${pyReprList(headers)}`);
  }
  const byName = headers.map((h, i) => (pattern.test(h) ? i : -1)).filter((i) => i >= 0);
  const scores = new Map<number, number>();
  let best: [number, number | null] = [0, null];
  headers.forEach((_, i) => {
    const vals = rows.slice(0, 300).filter((r) => i < r.length && filled(r[i])).map((r) => r[i]);
    if (!vals.length) return;
    const s = vals.filter(check).length / vals.length;
    scores.set(i, s);
    if (s > best[0] || (s === best[0] && best[1] !== null && i > best[1]) || best[1] === null) best = [s, i];
  });
  for (const i of byName) if ((scores.get(i) ?? 0) >= 0.5) return i;
  return best[0] >= 0.8 ? best[1] : null;
}

// ------------------------------------------------------------------ reading

/** exceljs cell value -> what openpyxl (data_only, read_only) would give. */
function toCellValue(v: ExcelJS.CellValue | undefined): CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (v instanceof Date) {
    const ms = v.getTime();
    if (ms >= EXCEL_EPOCH && ms < EXCEL_EPOCH + DAY_MS) {   // time of day only: Python datetime.time
      const p = parts(ms);
      return [p.h, p.mi, p.s].map((n) => String(n).padStart(2, "0")).join(":");
    }
    return new CellDate(ms);
  }
  if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join("");
    if ("formula" in o || "sharedFormula" in o) return toCellValue(o.result as ExcelJS.CellValue);
    if ("hyperlink" in o) return toCellValue(o.text as ExcelJS.CellValue);
    if ("error" in o) return String(o.error);
  }
  return String(v);
}

export interface Report {
  sheetName: string;
  headers: string[];
  rows: CellValue[][];
}

export async function readReport(file: string, sheet?: string): Promise<Report> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = sheet ? wb.getWorksheet(sheet) : wb.worksheets[0];
  if (!ws) throw new AuditStop(sheet ? `Лист «${sheet}» не найден` : "В файле нет листов");

  const allRows: CellValue[][] = [];
  let width = 0;
  for (let i = 1; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    const vals: CellValue[] = [];
    for (let j = 1; j <= row.cellCount; j++) vals.push(toCellValue(row.getCell(j).value));
    width = Math.max(width, vals.length);
    allRows.push(vals);
  }
  for (const r of allRows) while (r.length < width) r.push(null);   // read_only rows are padded

  let hdrIdx = allRows.slice(0, 20).findIndex((r) => r.filter(filled).length >= 2);
  if (hdrIdx < 0) hdrIdx = 0;
  const first = allRows[hdrIdx] ?? [];
  let headers: string[];
  let data: CellValue[][];
  // no header row: the first filled row already holds data (a phone number or a date)
  if (first.filter(filled).some((c) => normPhone(c) || parseCellDate(c) !== null)) {
    headers = Array.from({ length: width }, (_, j) => `Столбец ${columnLetter(j + 1)}`);
    data = allRows.slice(hdrIdx);
  } else {
    headers = first.map((c, j) => (c !== null ? pyStr(c).trim() : `Столбец ${columnLetter(j + 1)}`));
    for (let j = headers.length; j < width; j++) headers.push(`Столбец ${columnLetter(j + 1)}`);
    data = allRows.slice(hdrIdx + 1);
  }
  const rows = data.filter((r) => r.some(filled))
    .map((r) => (r.length < headers.length ? [...r, ...Array(headers.length - r.length).fill(null)] : r));
  return { sheetName: ws.name, headers, rows };
}
