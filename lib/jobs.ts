/**
 * Running audits, kept in memory of the single `next start` process
 * (like JOBS in web.py). Files live in the system temp folder.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AuditResult, DEFAULT_ARGS, audit } from "./audit";
import { packRecordings } from "./pack";
import { AuditStop, fmtDay } from "./py";
import type { ServerConfig } from "./recordings";
import { loadConfig } from "./config";

export const WORK = path.join(os.tmpdir(), "call-audit-web");
const KEEP_MS = 24 * 3600 * 1000;    // finished jobs and their files are removed after a day

export interface PackState {
  state: "idle" | "running" | "done" | "error";
  done: number;
  total: number;
  name?: string;
  path?: string;
  errors?: number;
  error?: string;
}

export interface Job {
  state: "running" | "done" | "error";
  log: string[];
  result: AuditResult | null;
  name: string;              // <report>_ПРОВЕРКА.xlsx
  dir: string;
  created: number;
  pack?: PackState;
}

export interface RunParams {
  filename?: string;
  date?: string;
  lookback?: string | number;
  min_mb?: string | number;
  phone_col?: string;
  date_col?: string;
  end_date_col?: string;
  operator_col?: string;
}

// survives Next.js loading the route modules separately (and hot reload in dev)
const g = globalThis as unknown as { __callAuditJobs?: Map<string, Job> };
export const JOBS: Map<string, Job> = (g.__callAuditJobs ??= new Map());

function cleanup(): void {
  const now = Date.now();
  for (const [id, j] of JOBS) {
    if (j.state !== "running" && j.pack?.state !== "running" && now - j.created > KEEP_MS) {
      JOBS.delete(id);
      fs.rm(j.dir, { recursive: true, force: true }, () => {});
    }
  }
}

/** Python int("...") / float("...") on a form field, with `or default`. */
function num(v: string | number | undefined, dflt: number, int: boolean): number {
  if (v === undefined || v === "" || v === 0) return dflt;
  const s = String(v).trim();
  const n = Number(s);
  if (s === "" || Number.isNaN(n) || (int && !/^[+-]?\d+$/.test(s))) throw new AuditStop(`Неверное число: ${v}`);
  return n;
}

export function startJob(id: string, report: string, stem: string, params: RunParams, servers: ServerConfig[]): void {
  cleanup();
  const dir = path.dirname(report);
  const job: Job = { state: "running", log: [], result: null, name: `${stem}_ПРОВЕРКА.xlsx`, dir, created: Date.now() };
  JOBS.set(id, job);
  const log = (line: string) => job.log.push(line + "\n");
  void (async () => {
    try {
      const cfg = { timezone_offset_hours: loadConfig().timezone_offset_hours ?? 5, servers };
      const col = (k: keyof RunParams) => String(params[k] ?? "").trim() || undefined;
      job.result = await audit({
        ...DEFAULT_ARGS,
        report,
        lookback: num(params.lookback, 14, true),
        minSizeMb: num(params.min_mb, 1, false),
        date: params.date || undefined,
        phoneCol: col("phone_col"),
        dateCol: col("date_col"),
        endDateCol: col("end_date_col"),
        operatorCol: col("operator_col"),
        out: path.join(dir, job.name),
        reportName: params.filename || path.basename(report),
      }, cfg, log);
      job.state = "done";
    } catch (e) {
      if (e instanceof AuditStop) job.log.push(`\nSTOPPED: ${e.message}\n`);
      else job.log.push(`\nERROR: ${(e as Error)?.message ?? e}\n${(e as Error)?.stack ?? ""}\n`);
      job.state = "error";
    }
  })();
}

/** Start packing the recordings ZIP (if not running yet) and return its state. */
export function startPack(id: string): PackState | null {
  const job = JOBS.get(id);
  if (!job?.result) return null;
  const p = (job.pack ??= { state: "idle", done: 0, total: 0 });
  if (p.state === "idle" || p.state === "error") {
    const res = job.result;
    Object.assign(p, { state: "running", done: 0, total: res.pack_files, error: undefined });
    const days = [...new Set(res.pack.map((i) => i.day))].sort((a, b) => a - b);
    let period = days.length
      ? `${fmtDay(days[0], "%d.%m.%Y")}-${fmtDay(days[days.length - 1], "%d.%m.%Y")}` : "пусто";
    if (days.length === 1) period = fmtDay(days[0], "%d.%m.%Y");
    const base = job.name.includes("_ПРОВЕРКА") ? job.name.slice(0, job.name.lastIndexOf("_ПРОВЕРКА")) : job.name;
    p.name = `${base}_ЗАПИСИ_${period}.zip`;
    p.path = path.join(job.dir, "recordings.zip");
    packRecordings(res.cfg, res.pack, p.path, (done, total) => { p.done = done; p.total = total; })
      .then((out) => { p.errors = out.errors.length; p.state = "done"; })
      .catch((e) => { p.state = "error"; p.error = String((e as Error)?.message ?? e); console.error(e); });
  }
  return p;
}
