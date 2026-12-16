/**
 * Small helpers that reproduce Python behaviour the audit depends on, so the
 * TypeScript port gives the same results as audit.py:
 * naive datetimes, str(), truthiness, round() (half-even) and number formats.
 *
 * Datetimes are "naive" like in Python: a number of milliseconds where the
 * UTC fields ARE the local wall-clock time. Always read them with getUTC*.
 */

export const DAY_MS = 86_400_000;

/** A date/time value read from an Excel cell (Python: datetime). */
export class CellDate {
  constructor(public readonly ms: number) {}
}

/** A value read from a report cell, as openpyxl would give it. */
export type CellValue = string | number | boolean | CellDate | null;

// ------------------------------------------------------------------ datetimes

function daysInMonth(y: number, m: number): number {
  return [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/** Python dt.datetime(y, mo, d, hh, mm, ss): null where Python raises ValueError. */
export function makeDateTime(y: number, mo: number, d: number, hh = 0, mm = 0, ss = 0): number | null {
  if (!(y >= 1 && y <= 9999 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo)
    && hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59)) return null;
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);        // setUTCFullYear keeps years < 100 as they are
  t.setUTCHours(hh, mm, ss, 0);
  return t.getTime();
}

/** Day number (days since 1970-01-01) of a naive datetime: Python's .date(). */
export const dayOf = (ms: number): number => Math.floor(ms / DAY_MS);
export const dayStart = (day: number): number => day * DAY_MS;

const p2 = (n: number) => String(n).padStart(2, "0");
const p4 = (n: number) => String(n).padStart(4, "0");

export function parts(ms: number) {
  const t = new Date(ms);
  return {
    y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(),
    h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), ms: t.getUTCMilliseconds(),
  };
}

/** strftime with the few codes the audit uses: %Y %m %d %H %M %S */
export function strftime(ms: number, fmt: string): string {
  const p = parts(ms);
  return fmt.replace(/%([YmdHMS])/g, (_, c: string) => {
    switch (c) {
      case "Y": return p4(p.y);
      case "m": return p2(p.mo);
      case "d": return p2(p.d);
      case "H": return p2(p.h);
      case "M": return p2(p.mi);
      default: return p2(p.s);
    }
  });
}

export const fmtDay = (day: number, fmt: string) => strftime(dayStart(day), fmt);

// -------------------------------------------------------------- str / truthy

/** Python str(value) for a cell value. */
export function pyStr(v: CellValue | undefined): string {
  if (v === null || v === undefined) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return pyNumStr(v);
  if (v instanceof CellDate) {
    const p = parts(v.ms);
    const base = `${p4(p.y)}-${p2(p.mo)}-${p2(p.d)} ${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}`;
    return p.ms ? `${base}.${String(p.ms * 1000).padStart(6, "0")}` : base;
  }
  return v;
}

function pyNumStr(v: number): string {
  if (Number.isInteger(v)) return Math.abs(v) < 1e16 ? String(v) : BigInt(v).toString();
  if (!Number.isFinite(v)) return Number.isNaN(v) ? "nan" : v > 0 ? "inf" : "-inf";
  // repr(float): same shortest digits as JS, only the exponent spelling differs
  return String(v).replace(/e([+-])(\d)$/, "e$10$2");
}

/** Python truthiness of a cell value. */
export function pyTruthy(v: CellValue | undefined): boolean {
  return !(v === null || v === undefined || v === "" || v === 0 || v === false);
}

/** `value not in (None, "")` */
export const filled = (v: CellValue | undefined): boolean => !(v === null || v === undefined || v === "");

// ------------------------------------------------------------------ numbers

/**
 * Python's correctly rounded formatting: format(x, f".{n}f") / round(x, n).
 * Ties are decided on the exact binary value, and exact ties go to the even digit.
 */
export function pyFixed(x: number, n: number): string {
  if (!Number.isFinite(x)) return String(x);
  const neg = x < 0;
  const exact = Math.abs(x).toFixed(100);         // exact decimal expansion of the double
  const [ip, fp] = exact.split(".");
  const keep = fp.slice(0, n);
  const rest = fp.slice(n);
  let digits = ip + keep;                          // integer string scaled by 10^n
  const first = rest[0];
  const tail = rest.slice(1);
  let up = false;
  if (first > "5") up = true;
  else if (first === "5") up = /[1-9]/.test(tail) || Number(digits[digits.length - 1]) % 2 === 1;
  if (up) {
    const arr = digits.split("");
    let i = arr.length - 1;
    while (i >= 0) {
      if (arr[i] === "9") { arr[i] = "0"; i--; } else { arr[i] = String(Number(arr[i]) + 1); break; }
    }
    digits = (i < 0 ? "1" : "") + arr.join("");
  }
  const intPart = digits.slice(0, digits.length - n).replace(/^0+(?=\d)/, "") || "0";
  const out = n ? `${intPart}.${digits.slice(digits.length - n)}` : intPart;
  return neg && /[1-9]/.test(out) ? `-${out}` : out;
}

/** Python round(x, n). */
export const pyRound = (x: number, n = 0): number => Number(pyFixed(x, n));

/** Python f"{x:g}" for the sizes used here (1, 0.5, 1.5 ...). */
export function pyG(x: number): string {
  if (Number.isInteger(x)) return String(x);
  return String(Number(x.toPrecision(6)));
}

/** repr() of a list of strings, for error messages that list the columns. */
export function pyReprList(xs: string[]): string {
  return "[" + xs.map((s) => (s.includes("'") && !s.includes('"')
    ? `"${s.replace(/\\/g, "\\\\")}"`
    : `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`)).join(", ") + "]";
}

// -------------------------------------------------------------------- misc

/** Python: Counter / dict insertion order. */
export function countBy<T>(xs: Iterable<T>, key: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of xs) {
    const k = key(x);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/** First element with the biggest key (Python max(..., key=)). */
export function maxBy<T>(xs: T[], key: (x: T) => number): T {
  let best = xs[0];
  let bk = key(best);
  for (const x of xs.slice(1)) {
    const k = key(x);
    if (k > bk) { best = x; bk = k; }
  }
  return best;
}

/** First element with the smallest key (Python min(..., key=)). */
export function minBy<T>(xs: T[], key: (x: T) => number): T {
  let best = xs[0];
  let bk = key(best);
  for (const x of xs.slice(1)) {
    const k = key(x);
    if (k < bk) { best = x; bk = k; }
  }
  return best;
}

/** Run fn over items with at most `limit` running at once; results stay in input order. */
export function mapOrdered<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R>[] {
  const out: Promise<R>[] = [];
  let running = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    running--;
    queue.shift()?.();
  };
  for (const item of items) {
    out.push(new Promise<R>((resolve, reject) => {
      const start = () => {
        running++;
        fn(item).then(resolve, reject).finally(next);
      };
      if (running < limit) start(); else queue.push(start);
    }));
  }
  return out;
}

/** Excel column letters to a 1-based number (openpyxl column_index_from_string). */
export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/** 1-based column number to letters (openpyxl get_column_letter). */
export function columnLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Thrown where audit.py calls sys.exit(message): the run stops with that message. */
export class AuditStop extends Error {}
