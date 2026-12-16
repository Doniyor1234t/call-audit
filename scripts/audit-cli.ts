/**
 * Command-line audit, same options as audit.py:
 *   npm run audit -- report.xlsx
 *   npm run audit -- report.xlsx --date 2026-09-21 --lookback 14 --zip records.zip
 */
import { parseArgs } from "node:util";
import { DEFAULT_ARGS, audit } from "../lib/audit";
import { CONFIG_PATH, loadConfig } from "../lib/config";
import { AuditStop } from "../lib/py";

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sheet: { type: "string" },
    "phone-col": { type: "string" },
    "date-col": { type: "string" },
    "end-date-col": { type: "string" },
    "operator-col": { type: "string" },
    date: { type: "string" },
    lookback: { type: "string" },
    lookahead: { type: "string" },
    "min-size-mb": { type: "string" },
    "time-tolerance": { type: "string" },
    "clock-tolerance": { type: "string" },
    "max-call-minutes": { type: "string" },
    config: { type: "string" },
    out: { type: "string" },
    zip: { type: "string" },
  },
});

if (positionals.length !== 1) {
  console.error("usage: npm run audit -- report.xlsx [--date YYYY-MM-DD] [--lookback N] [--out file.xlsx] [--zip file.zip] ...");
  process.exit(2);
}
const n = (v: string | undefined, d: number) => (v === undefined ? d : Number(v));

audit({
  report: positionals[0],
  sheet: o.sheet,
  phoneCol: o["phone-col"],
  dateCol: o["date-col"],
  endDateCol: o["end-date-col"],
  operatorCol: o["operator-col"],
  date: o.date,
  lookback: n(o.lookback, DEFAULT_ARGS.lookback),
  lookahead: n(o.lookahead, DEFAULT_ARGS.lookahead),
  minSizeMb: n(o["min-size-mb"], DEFAULT_ARGS.minSizeMb),
  timeTolerance: n(o["time-tolerance"], DEFAULT_ARGS.timeTolerance),
  clockTolerance: n(o["clock-tolerance"], DEFAULT_ARGS.clockTolerance),
  maxCallMinutes: n(o["max-call-minutes"], DEFAULT_ARGS.maxCallMinutes),
  out: o.out,
  zip: o.zip,
}, loadConfig(o.config ?? CONFIG_PATH)).catch((e) => {
  console.error(e instanceof AuditStop ? e.message : e);
  process.exit(1);
});
