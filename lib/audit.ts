/**
 * Call audit: cross-check phone numbers in an operator survey report (Excel)
 * against call recordings stored on one or more recording servers.
 * Port of audit.py; the results and the Excel output are meant to be identical.
 */
import path from "node:path";
import ExcelJS from "exceljs";
import {
  AuditStop, CellDate, type CellValue, DAY_MS, columnLetter, countBy, dayOf, dayStart, fmtDay,
  maxBy, minBy, parts, pyFixed, pyG, pyReprList, pyRound, pyStr, pyTruthy, strftime,
} from "./py";
import {
  type AuditConfig, type Recording, collectRecordings, flagRecording,
} from "./recordings";
import {
  DATE_HDR, END_HDR, OPER_HDR, PHONE_HDR, findCol, findEndCol, normPhone, parseCellDate,
  periodDirection, readReport,
} from "./report";
import { type PackItem, packRecordings } from "./pack";
import type { Status } from "./api-types";

export interface AuditArgs {
  report: string;              // path of the .xlsx
  sheet?: string;
  phoneCol?: string;
  dateCol?: string;
  endDateCol?: string;
  operatorCol?: string;
  date?: string;               // YYYY-MM-DD for all rows, if the report has no date column
  lookback: number;            // also scan N days before the survey date
  lookahead: number;           // ... and N days after
  minSizeMb: number;           // recordings smaller than this are not valid
  timeTolerance: number;       // max minutes between report time and recording
  clockTolerance: number;      // max minutes between filename time and call-id time
  maxCallMinutes: number;      // file modified later than this after the call = suspicious
  out?: string;
  zip?: string;
  reportName?: string;         // shown on the summary sheet (the uploaded file's name)
}

export const DEFAULT_ARGS = {
  lookback: 14, lookahead: 1, minSizeMb: 1, timeTolerance: 60, clockTolerance: 2, maxCallMinutes: 180,
} satisfies Partial<AuditArgs>;


export const STATUS_STYLE: Record<Status, string> = {
  OK: "C6EFCE",
  SUSPICIOUS: "FFEB9C",
  SHORT_CALLS_ONLY: "F8CBAD",
  OTHER_DATE_ONLY: "F4B084",
  NOT_FOUND: "FF9999",
  NO_PHONE: "D9D9D9",
};
const STATUSES = Object.keys(STATUS_STYLE) as Status[];

// what people see (Russian); internal codes above stay the same
export const STATUS_RU: Record<Status, string> = {
  OK: "OK",
  SUSPICIOUS: "ПОДОЗРИТЕЛЬНО",
  SHORT_CALLS_ONLY: "КОРОТКИЕ ЗВОНКИ",
  OTHER_DATE_ONLY: "ЗАПИСЬ ДРУГОГО ДНЯ",
  NOT_FOUND: "НЕТ ЗАПИСИ",
  NO_PHONE: "НЕТ НОМЕРА",
};

const STATUS_HELP: Record<Status, string> = {
  OK: "Есть действительная запись (не меньше минимального размера, по умолчанию 1 МБ) с этим номером за период опроса (от даты начала до даты окончания).",
  SUSPICIOUS: "Запись есть, но есть признаки нарушения (см. столбец «Замечания»).",
  SHORT_CALLS_ONLY: "За период опроса номеру звонили, но все записи меньше минимального размера (по умолчанию 1 МБ) — интервью не засчитывается.",
  OTHER_DATE_ONLY: "Действительная запись есть только вне периода опроса (возможно, использована старая запись).",
  NOT_FOUND: "Ни на одном сервере нет действительной записи с этим номером за проверенный период.",
  NO_PHONE: "Номер телефона в отчёте не удалось прочитать.",
};

const FLAG_RU: [RegExp, string][] = [
  [/^DUPLICATE_IN_REPORT$/, "Номер повторяется в отчёте в тот же день"],
  [/^SAME_RECORDING_USED_TWICE$/, "Одна запись использована для нескольких строк"],
  [/^TIME_DIFF_(\d+)min$/, "Звонок вне времени опроса (отличается на $1 мин)"],
  [/^OPERATOR_EXT_(\w+)$/, "Звонок с номера другого оператора ($1)"],
  [/^NAME_TIME≠CALL_ID$/, "Время в имени файла не совпадает с ID звонка (файл переименован?)"],
  [/^FILE_MODIFIED_LATER\((-?\d+)min\)$/, "Файл изменён через $1 мин после звонка (заменён?)"],
  [/^FILE_MODIFIED_BEFORE\((-?\d+)min\)$/, "Файл изменён раньше времени звонка ($1 мин)"],
  [/^NO_TIME_IN_NAME$/, "В имени файла нет времени"],
  [/^TOO_SHORT$/, "Запись слишком короткая"],
];

export function flagRu(flag: string): string {
  for (const [pat, repl] of FLAG_RU) if (pat.test(flag)) return flag.replace(pat, repl);
  return flag;
}

interface RowResult {
  status: Status;
  flags: string[];
  best: Recording | null;
  sameDay: Recording[];        // every recording in the interview period, short ones included
  otherDays: Recording[];      // valid recordings outside the period
  start: number | null;
  end: number | null;
}

export interface AuditResult {
  out: string;
  total: number;
  counts: Partial<Record<Status, number>>;
  errors: string[];
  recordings: number;
  per_server: Record<string, number>;
  per_operator: Record<string, Partial<Record<Status, number>>>;
  operator_from_report: boolean;
  pack: PackItem[];
  cfg: AuditConfig;
  pack_files: number;
}

const has = (x: Recording, f: string) => x.flags.includes(f);
/** sort key `x.call_time or datetime.min` */
export const byCallTime = (a: Recording, b: Recording) =>
  a.callTime === b.callTime ? 0 : a.callTime === null ? -1 : b.callTime === null ? 1 : a.callTime - b.callTime;
const fromEntries = (m: Map<string, number>) => Object.fromEntries(m) as Record<string, number>;

export async function audit(args: AuditArgs, cfg: AuditConfig, log: (line: string) => void = console.log): Promise<AuditResult> {
  const { sheetName, headers, rows } = await readReport(args.report, args.sheet);

  const phoneI = findCol(headers, args.phoneCol, PHONE_HDR, rows, (v) => !!normPhone(v));
  if (phoneI === null) throw new AuditStop(`Не удалось найти столбец с телефонами — укажите его вручную. Столбцы: ${pyReprList(headers)}`);
  let dateI = !args.date ? findCol(headers, args.dateCol, DATE_HDR, rows, (v) => parseCellDate(v) !== null) : null;
  if (dateI === phoneI) dateI = null;
  let operI: number | null = null;
  if (args.operatorCol) {
    operI = findCol(headers, args.operatorCol, OPER_HDR, rows, () => true);
  } else {
    const named = headers.findIndex((h) => OPER_HDR.test(h));
    operI = named >= 0 ? named : null;
  }

  // second date column: when the interview was finished (recalls can spread it over several days)
  let endI: number | null = null;
  if (dateI !== null) {
    if (args.endDateCol) {
      endI = findCol(headers, args.endDateCol, END_HDR, rows, (v) => parseCellDate(v) !== null);
    } else {
      endI = findEndCol(headers, rows, dateI, new Set([phoneI, operI]));
      // auto-detected columns in the wrong order: the earlier date is the start
      if (endI !== null && !args.dateCol && periodDirection(rows, dateI, endI) < 0) [dateI, endI] = [endI, dateI];
    }
    if (endI === dateI) endI = null;
  }

  log(`Лист: ${sheetName} | строк: ${rows.length}`);
  log(`Столбец телефона:  ${headers[phoneI]}`);
  log(`Столбец даты:      ${dateI !== null ? headers[dateI] : "(нет, используется указанная дата)"}`);
  log(`Дата окончания:    ${endI !== null ? headers[endI] : "(нет, период = один день)"}`);
  log(`Столбец оператора: ${operI !== null ? headers[operI] : "(нет)"}`);

  let fixedDate: number | null = null;
  if (args.date) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(args.date.trim());
    fixedDate = m ? dayStart(dayOf(Date.UTC(+m[1], +m[2] - 1, +m[3]))) : null;
    if (fixedDate === null || Number.isNaN(fixedDate)) throw new AuditStop(`Неверная дата: ${args.date}`);
  }
  const rowDt: (number | null)[] = [];
  const rowEnd: (number | null)[] = [];
  for (const r of rows) {
    let start = fixedDate ?? (dateI !== null ? parseCellDate(r[dateI]) : null);
    let end = endI !== null ? parseCellDate(r[endI]) : null;
    if (start === null) start = end;
    if (end === null || start === null || end < start) end = start;
    rowDt.push(start);
    rowEnd.push(end);
  }

  const surveyDays = [...new Set(rowDt.filter((d): d is number => d !== null).map(dayOf))].sort((a, b) => a - b);
  if (!surveyDays.length) throw new AuditStop("В отчёте нет дат — укажите дату опроса.");
  const scan = new Set<number>();
  rowDt.forEach((s, i) => {
    if (s === null) return;
    const e = rowEnd[i]!;
    const span = dayOf(e) - dayOf(s);
    for (let k = -args.lookback; k <= span + args.lookahead; k++) scan.add(dayOf(s) + k);
  });
  const scanDays = [...scan].sort((a, b) => a - b);
  const multi = rowDt.filter((s, i) => s !== null && dayOf(rowEnd[i]!) > dayOf(s)).length;
  log(`Даты опроса:       ${surveyDays.map((d) => fmtDay(d, "%d.%m.%Y")).join(", ")}`);
  if (multi) log(`Опросов с перезвоном на другой день: ${multi}`);
  log(`Проверяю ${scanDays.length} дн. × ${cfg.servers.length} серв. ...`);

  const { recs, errors } = await collectRecordings(cfg, scanDays);
  for (const e of errors) log(`  ВНИМАНИЕ, сервер не проверен: ${e}`);
  for (const r of recs) flagRecording(r, args);
  const perServer = countBy(recs, (r) => r.server);
  log(`Найдено записей: ${recs.length}  (${[...perServer].map(([k, v]) => `${k}: ${v}`).join(", ")})`);

  const byPhone = new Map<string, Recording[]>();
  for (const r of recs) {
    // a report phone matches if its 9 digits are included anywhere in the file name
    for (const k of r.keys.length ? r.keys : r.phone ? [r.phone] : []) {
      if (!byPhone.has(k)) byPhone.set(k, []);
      byPhone.get(k)!.push(r);
    }
  }

  const dayKey = (phone: string, d: number | null) => `${phone}|${d === null ? "" : dayOf(d)}`;
  const phoneDayCount = countBy(rows.map((r, i) => dayKey(normPhone(r[phoneI]), rowDt[i])), (k) => k);
  const recUsedBy = new Map<string, number[]>();

  const results: RowResult[] = [];
  rows.forEach((r, idx) => {
    const rdt = rowDt[idx];
    const rend = rowEnd[idx];
    const phone = normPhone(r[phoneI]);
    const res: RowResult = { status: "NO_PHONE", flags: [], best: null, sameDay: [], otherDays: [], start: rdt, end: rend };
    results.push(res);
    if (!phone) return;
    const day = rdt !== null ? dayOf(rdt) : null;
    const lastDay = rend !== null ? dayOf(rend) : null;
    const mine = [...(byPhone.get(phone) ?? [])].sort(byCallTime);
    // every recording from the start day to the finish day belongs to this interview
    const same = mine.filter((x) => day === null
      || (x.callTime !== null && day <= dayOf(x.callTime) && dayOf(x.callTime) <= lastDay!));
    const sameSet = new Set(same);
    const realSame = same.filter((x) => !has(x, "TOO_SHORT"));
    const realOther = mine.filter((x) => !sameSet.has(x) && !has(x, "TOO_SHORT"));
    res.sameDay = same;
    res.otherDays = realOther;

    if ((phoneDayCount.get(dayKey(phone, rdt)) ?? 0) > 1) res.flags.push("DUPLICATE_IN_REPORT");

    if (realSame.length) {
      // if the report has times: prefer recordings inside [start, finish] (± tolerance),
      // and among those the biggest (longest) one; otherwise just the biggest
      let best: Recording;
      const p = rdt !== null ? parts(rdt) : null;
      const hasTime = p !== null && (p.h || p.mi) && fixedDate === null;
      if (hasTime) {
        const lo = rdt!;
        const pe = parts(rend!);
        const hi = pe.h || pe.mi || pe.s ? rend! : dayStart(dayOf(rend!)) + DAY_MS - 0.001;   // time.max
        const dist = (x: Recording) => {
          const t = x.callTime!;
          if (lo <= t && t <= hi) return 0;
          return Math.min(Math.abs(t - lo) / 1000, Math.abs(t - hi) / 1000) / 60;
        };
        const close = realSame.filter((x) => dist(x) <= args.timeTolerance);
        if (close.length) {
          best = maxBy(close, (x) => x.size);
        } else {
          best = minBy(realSame, dist);
          res.flags.push(`TIME_DIFF_${Math.trunc(dist(best))}min`);
        }
      } else {
        best = maxBy(realSame, (x) => x.size);
      }
      res.best = best;
      res.flags.push(...best.flags);
      if (!recUsedBy.has(best.url)) recUsedBy.set(best.url, []);
      recUsedBy.get(best.url)!.push(idx);
      if (operI !== null && best.ext) {
        const v = r[operI];
        const op = (pyTruthy(v) ? pyStr(v) : "").replace(/\D/g, "");
        if (op && op !== best.ext && !pyStr(v).includes(best.ext)) res.flags.push(`OPERATOR_EXT_${best.ext}`);
      }
      res.status = res.flags.length ? "SUSPICIOUS" : "OK";
    } else if (same.length) {
      res.status = "SHORT_CALLS_ONLY";
    } else if (realOther.length) {
      res.status = "OTHER_DATE_ONLY";
    } else {
      res.status = "NOT_FOUND";
    }
  });

  for (const idxs of recUsedBy.values()) {
    if (idxs.length > 1) {
      for (const i of idxs) {
        results[i].flags.push("SAME_RECORDING_USED_TWICE");
        if (results[i].status === "OK") results[i].status = "SUSPICIOUS";
      }
    }
  }

  const out = args.out
    ?? path.join(path.dirname(args.report), path.basename(args.report, path.extname(args.report)) + "_AUDIT.xlsx");
  const operatorKey = (r: CellValue[], res: RowResult) => (operI !== null
    ? (pyTruthy(r[operI]) ? pyStr(r[operI]) : "(пусто)")
    : (res.best ? res.best.ext : "(нет записи)"));
  await writeOutput(out, headers, rows, results, recs, operI, scanDays, errors, args, operatorKey);

  // valid recordings of each report phone within its interview period, for the ZIP of recordings
  const pack = new Map<string, { day: number; phone: string; recs: Map<string, Recording> }>();
  rows.forEach((r, i) => {
    const res = results[i];
    const phone = normPhone(r[phoneI]);
    const valid = res.sameDay.filter((x) => !has(x, "TOO_SHORT"));
    if (phone && valid.length && res.start !== null) {
      const day = dayOf(res.start);
      const key = `${day}|${phone}`;
      if (!pack.has(key)) pack.set(key, { day, phone, recs: new Map() });
      for (const x of valid) pack.get(key)!.recs.set(x.url, x);
    }
  });
  const packItems: PackItem[] = [...pack.values()]
    .sort((a, b) => a.day - b.day || (a.phone < b.phone ? -1 : a.phone > b.phone ? 1 : 0))
    .map((v) => ({ day: v.day, phone: v.phone, recs: [...v.recs.values()] }));
  if (args.zip) await packRecordings(cfg, packItems, args.zip, undefined, log);

  const c = countBy(results, (x) => x.status);
  log("\nРезультат:");
  for (const k of STATUSES) {
    const n = c.get(k);
    if (n) log(`  ${STATUS_RU[k].padEnd(20)} ${String(n).padStart(6)}  (${pyFixed((n / rows.length) * 100, 1)}%)`);
  }
  log(`\nСохранено: ${out}`);

  const perOp = new Map<string, Map<string, number>>();
  rows.forEach((r, i) => {
    const key = operatorKey(r, results[i]);
    if (!perOp.has(key)) perOp.set(key, new Map());
    const m = perOp.get(key)!;
    m.set(results[i].status, (m.get(results[i].status) ?? 0) + 1);
  });
  return {
    out, total: rows.length, counts: fromEntries(c), errors,
    recordings: recs.length,
    per_server: fromEntries(perServer),
    per_operator: Object.fromEntries([...perOp].map(([k, v]) => [k, fromEntries(v)])),
    operator_from_report: operI !== null,
    pack: packItems, cfg,
    pack_files: packItems.reduce((n, i) => n + i.recs.length, 0),
  };
}

// ------------------------------------------------------------------ output

const fmt = (d: number | null) => (d !== null ? strftime(d, "%d.%m.%Y %H:%M:%S") : "");
const kb = (size: number) => pyRound(size / 1024);

type OutValue = CellValue | undefined;

/** Appends rows and remembers the column widths like audit.py's autosize(). */
class Sheet {
  widths = new Map<number, number>();
  constructor(public ws: ExcelJS.Worksheet) {}

  append(values: OutValue[]): ExcelJS.Row {
    const row = this.ws.addRow(values.map((v) => (v instanceof CellDate ? new Date(v.ms) : v ?? null)));
    values.forEach((v, j) => {
      if (v === null || v === undefined) return;
      if (v instanceof CellDate) row.getCell(j + 1).numFmt = "yyyy-mm-dd h:mm:ss";
      this.widths.set(j + 1, Math.max(this.widths.get(j + 1) ?? 0, pyStr(v).length));
    });
    return row;
  }

  header(values: string[], freeze = true): void {
    const row = this.append(values);
    row.eachCell({ includeEmpty: true }, (c) => {
      c.font = { bold: true };
      c.fill = fill("DDEBF7");
    });
    if (freeze) this.ws.views = [{ state: "frozen", xSplit: 0, ySplit: row.number, topLeftCell: `A${row.number + 1}` }];
  }

  autosize(maxW = 60): void {
    for (const [col, w] of this.widths) {
      const width = Math.min(Math.max(w + 2, 8), maxW);
      // exceljs drops a width of exactly 9 (its "default"); Excel's real default is 8.43
      this.ws.getColumn(col).width = width === 9 ? 9.0001 : width;
    }
  }
}

const fill = (rgb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb: "FF" + rgb } });

function link(cell: ExcelJS.Cell, url: string): void {
  cell.value = { text: String(cell.value ?? url), hyperlink: url };
}

async function writeOutput(out: string, headers: string[], rows: CellValue[][], results: RowResult[], recs: Recording[],
  operI: number | null, scanDays: number[], errors: string[], args: AuditArgs,
  operatorKey: (r: CellValue[], res: RowResult) => string): Promise<void> {
  const wb = new ExcelJS.Workbook();

  // 1. report + audit columns
  const ws = new Sheet(wb.addWorksheet("Проверка"));
  const extra = ["СТАТУС", "Замечания", "Запись", "Сервер", "Время записи",
    "Размер записи, КБ", "Внутр. номер оператора", "Период опроса", "Звонков за период",
    "Из них коротких", "Все звонки за период", "Действит. записи вне периода"];
  ws.header([...headers, ...extra]);
  const linkCol = headers.length + 3;
  rows.forEach((r, i) => {
    const res = results[i];
    const b = res.best;
    const other = [...new Set(res.otherDays.filter((x) => x.callTime !== null).map((x) => strftime(x.callTime!, "%d.%m.%Y")))]
      .sort().join(", ");
    const s = res.start;
    const e = res.end;
    const period = s === null ? "" : dayOf(e!) === dayOf(s) ? strftime(s, "%d.%m.%Y")
      : `${strftime(s, "%d.%m.%Y")} — ${strftime(e!, "%d.%m.%Y")}`;
    const calls = res.sameDay.filter((x) => x.callTime !== null).map((x) =>
      `${strftime(x.callTime!, "%d.%m %H:%M")} (${x.size >= 0 ? kb(x.size) : "?"} КБ${has(x, "TOO_SHORT") ? ", коротк." : ""})`).join(", ");
    const row = ws.append([...r,
      STATUS_RU[res.status], [...new Set(res.flags)].map(flagRu).join("; "),
      b ? b.filename : "", b ? b.server : "", b ? fmt(b.callTime) : "",
      b && b.size >= 0 ? kb(b.size) : "", b ? b.ext : "", period,
      res.sameDay.length, res.sameDay.filter((x) => has(x, "TOO_SHORT")).length, calls, other,
    ]);
    row.getCell(headers.length + 1).fill = fill(STATUS_STYLE[res.status]);
    if (b) {
      const cell = row.getCell(linkCol);
      link(cell, b.url);
      cell.font = { color: { argb: "FF0563C1" }, underline: "single" };
    }
  });
  ws.ws.autoFilter = `A1:${columnLetter(headers.length + extra.length)}${ws.ws.rowCount}`;
  ws.autosize();

  // 2. summary
  const sm = new Sheet(wb.addWorksheet("Итоги"));
  const now = new Date();
  sm.append(["Проверка звонков", strftime(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()), "%d.%m.%Y %H:%M")]);
  sm.append(["Отчёт", args.reportName || path.basename(args.report)]);
  sm.append(["Проверенные дни", `${fmtDay(scanDays[0], "%d.%m.%Y")} — ${fmtDay(scanDays[scanDays.length - 1], "%d.%m.%Y")}`]);
  sm.append(["Просмотрено записей", recs.length]);
  sm.append(["Минимальный размер записи", `${pyG(args.minSizeMb)} МБ`]);
  for (const e of errors) {
    const row = sm.append(["ОШИБКА СЕРВЕРА (не проверен)", e]);
    row.getCell(1).font = { bold: true, color: { argb: "FFC00000" } };
  }
  sm.append([]);
  sm.header(["Статус", "Строк", "%", "Что значит"], false);
  const c = countBy(results, (x) => x.status);
  for (const k of STATUSES) {
    const row = sm.append([STATUS_RU[k], c.get(k) ?? 0, pyRound((100 * (c.get(k) ?? 0)) / Math.max(rows.length, 1), 1), STATUS_HELP[k]]);
    row.getCell(1).fill = fill(STATUS_STYLE[k]);
  }
  sm.append([]);

  // per-operator table (operator from report column, else from the recording extension)
  const opTitle = operI !== null ? "Оператор" : "Внутр. номер оператора (из записи)";
  sm.header([opTitle, "Строк", ...STATUSES.map((k) => STATUS_RU[k]), "% нарушений"], false);
  const perOp = new Map<string, Map<string, number>>();
  rows.forEach((r, i) => {
    const key = operatorKey(r, results[i]);
    if (!perOp.has(key)) perOp.set(key, new Map());
    const m = perOp.get(key)!;
    m.set(results[i].status, (m.get(results[i].status) ?? 0) + 1);
  });
  const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  for (const [op, cnt] of [...perOp].sort((a, b) => total(b[1]) - total(a[1]))) {
    const t = total(cnt);
    const bad = t - (cnt.get("OK") ?? 0);
    sm.append([op, t, ...STATUSES.map((k) => cnt.get(k) ?? 0), pyRound((100 * bad) / t, 1)]);
  }
  sm.autosize(90);

  // 3. suspicious files on the servers (regardless of the report)
  const sf = new Sheet(wb.addWorksheet("Подозрительные файлы"));
  sf.header(["Сервер", "Файл", "Телефон", "Внутр. номер", "Время в имени", "Время по ID звонка",
    "Изменён на сервере", "Размер, КБ", "Замечания"]);
  const sorted = [...recs].sort((a, b) => (a.server < b.server ? -1 : a.server > b.server ? 1 : 0)
    || byCallTime(a, b));
  for (const r of sorted) {
    const fl = r.flags.filter((f) => f !== "TOO_SHORT");
    if (fl.length) {
      const row = sf.append([r.server, r.filename, r.rawPhone, r.ext, fmt(r.callTime), fmt(r.epochTime),
        fmt(r.mtime), r.size >= 0 ? kb(r.size) : "", fl.map(flagRu).join("; ")]);
      link(row.getCell(2), r.url);
    }
  }
  sf.autosize();
  await wb.xlsx.writeFile(out);
}
