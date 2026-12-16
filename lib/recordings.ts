/**
 * Recording servers: read the directory listing of each day, parse the file
 * names into recordings, and flag the ones that look tampered with.
 * Port of the "recordings" part of audit.py.
 */
import { fmtDay, makeDateTime, mapOrdered } from "./py";

export interface ServerConfig {
  name: string;
  url: string;
  user?: string;
  password?: string;
  user_env?: string;
  pass_env?: string;
}

export interface AuditConfig {
  timezone_offset_hours?: number;
  servers: ServerConfig[];
}

export interface Recording {
  server: string;
  url: string;
  filename: string;
  direction: string;          // out / in / external ...
  phone: string;              // normalized (last 9 digits)
  rawPhone: string;
  ext: string;                // operator extension, if present
  callTime: number | null;    // local time from the file name
  epochTime: number | null;   // local time from the call-id epoch
  mtime: number | null;       // "Last modified" on the server listing
  size: number;               // bytes (approx. from the listing), -1 if unknown
  flags: string[];
  keys: string[];             // every 9-digit number contained in the file name
}

/** Last 9 digits of a phone number (Uzbek national number). */
export function normDigits(text: string): string {
  const digits = text.replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : "";
}

const SIZE_RE = /^(\d+(?:\.\d+)?)([KMG]?)$/i;

export function parseSize(text: string): number {
  const m = SIZE_RE.exec(text.trim());
  if (!m) return -1;
  const mult = { "": 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[m[2].toUpperCase() as "" | "K" | "M" | "G"];
  return Math.trunc(parseFloat(m[1]) * mult);
}

const DATE_IN_NAME = /^20\d{6}$/;
const TIME_IN_NAME = /^\d{6}$/;
const CALL_ID_IN_NAME = /^\d{9,11}(?:\.\d+)?$/;
const AUDIO_EXT = /\.(mp3|wav|gsm|ogg|m4a)$/i;

/**
 * Parse e.g.
 *   out-998901234567-239-20260921-093034-1789965034.8185.mp3
 *   in-559000541-anonymous-20260921-093034-1789965034.8185.mp3
 *   external-201-330267475-20260921-101944-1789967984.230175.wav
 */
export function parseFilename(name: string, tzHours: number) {
  const stem = name.replace(AUDIO_EXT, "");
  const parts = stem.split("-");
  const dateIdx = parts.findIndex((p) => DATE_IN_NAME.test(p));
  if (dateIdx < 0) return null;
  const head = parts.slice(0, dateIdx);
  const direction = head.length && !/\d/.test(head[0]) ? head[0].toLowerCase() : "";
  let phone = "";
  let ext = "";
  for (const p of head) {
    const d = p.replace(/\D/g, "");
    if (d.length >= 7 && !phone) phone = p;
    else if (d.length >= 2 && d.length <= 5 && d === p && !ext) ext = p;
  }
  let callTime: number | null = null;
  let epochTime: number | null = null;
  if (dateIdx + 1 < parts.length && TIME_IN_NAME.test(parts[dateIdx + 1])) {
    const s = parts[dateIdx] + parts[dateIdx + 1];
    callTime = makeDateTime(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14));
  }
  if (dateIdx + 2 < parts.length) {
    const m = /^(\d{9,11})(?:\.\d+)?$/.exec(parts[dateIdx + 2]);
    if (m) epochTime = parseInt(m[1], 10) * 1000 + tzHours * 3_600_000;
  }
  return { direction, phone, ext, callTime, epochTime };
}

/**
 * All 9-digit sequences contained in the file name, so a report phone matches
 * a recording whenever its number is included anywhere in the name.
 * The date, time and call-id parts are skipped: they are not phone numbers.
 */
export function namePhoneKeys(name: string): string[] {
  const parts = name.replace(AUDIO_EXT, "").split("-");
  const skip = new Set<number>();
  const dateIdx = parts.findIndex((p) => DATE_IN_NAME.test(p));
  if (dateIdx >= 0) {
    skip.add(dateIdx);
    if (dateIdx + 1 < parts.length && TIME_IN_NAME.test(parts[dateIdx + 1])) skip.add(dateIdx + 1);
    if (dateIdx + 2 < parts.length && CALL_ID_IN_NAME.test(parts[dateIdx + 2])) skip.add(dateIdx + 2);
  }
  const keys: string[] = [];
  parts.forEach((p, i) => {
    if (skip.has(i)) return;
    for (const run of p.match(/\d{9,}/g) ?? []) {
      for (let k = 0; k + 9 <= run.length; k++) keys.push(run.slice(k, k + 9));
    }
  });
  return [...new Set(keys)];
}

const ROW_HREF = /href="([^"?/][^"]*)"/;
const ROW_DATE = /(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?|\d{2}-[A-Za-z]{3}-\d{4} \d{2}:\d{2})/;
// table listing: <td align="right">1.7K</td>   |   <pre> listing: "2026-09-21 10:20  433K"
const ROW_SIZE = />\s*(\d+(?:\.\d+)?[KMG]?)\s*<|\s(\d+(?:\.\d+)?[KMG]?)\s*$/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function parseListingDate(text: string): number | null {
  let m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (m) return makeDateTime(+m[1], +m[2], +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
  m = /^(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2})$/.exec(text);
  if (m) {
    const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    return mo ? makeDateTime(+m[3], mo, +m[1], +m[4], +m[5]) : null;
  }
  return null;
}

/** html.unescape for what directory listings use. */
function htmlUnescape(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return named[e.toLowerCase()] ?? all;
  });
}

/** urllib.parse.unquote: lenient percent-decoding. */
function unquote(s: string): string {
  return s.replace(/(%[0-9a-f]{2})+/gi, (seq) => {
    try {
      return decodeURIComponent(seq);
    } catch {
      return seq;
    }
  });
}

export function parseListing(page: string, baseUrl: string, server: string, tzHours: number): Recording[] {
  const recs: Recording[] = [];
  for (const line of page.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)) {
    const m = ROW_HREF.exec(line);
    if (!m) continue;
    const href = htmlUnescape(m[1]);
    const name = unquote(href.split("/").pop() ?? "");
    const parsed = parseFilename(name, tzHours);
    if (!parsed) continue;
    let rest = line.slice(m.index + m[0].length);
    let mtime: number | null = null;
    const dm = ROW_DATE.exec(rest);
    if (dm) {
      mtime = parseListingDate(dm[1]);
      rest = rest.slice(dm.index + dm[0].length);
    }
    let size = -1;
    const sm = ROW_SIZE.exec(rest);
    if (sm) size = parseSize(sm[1] ?? sm[2]);
    let url: string;
    try {
      url = new URL(href, baseUrl).href;
    } catch {
      url = baseUrl + href;
    }
    recs.push({
      server, url, filename: name, direction: parsed.direction,
      phone: normDigits(parsed.phone), rawPhone: parsed.phone, ext: parsed.ext,
      callTime: parsed.callTime, epochTime: parsed.epochTime, mtime, size, flags: [],
      keys: namePhoneKeys(name),
    });
  }
  return recs;
}

function authHeaders(user: string, password: string): Record<string, string> {
  const h: Record<string, string> = { "User-Agent": "call-audit" };
  if (user) h.Authorization = "Basic " + Buffer.from(`${user}:${password}`, "utf8").toString("base64");
  return h;
}

function errorText(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "TimeoutError" || e.name === "AbortError") return "timed out";
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    if (cause?.code) return `${cause.code}${cause.message ? ` (${cause.message})` : ""}`;
    return cause?.message || e.message;
  }
  return String(e);
}

/** A day's listing; "" when the server has no folder for that day (404). */
export async function fetchText(url: string, user = "", password = "", timeoutS = 60): Promise<string> {
  let r: Response;
  try {
    r = await fetch(url, { headers: authHeaders(user, password), signal: AbortSignal.timeout(timeoutS * 1000) });
  } catch (e) {
    throw new Error(`${url} -> ${errorText(e)}`);
  }
  if (r.status === 404) return "";          // no folder for that day
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  try {
    return new TextDecoder("utf-8").decode(await r.arrayBuffer());
  } catch (e) {
    throw new Error(`${url} -> ${errorText(e)}`);
  }
}

export async function fetchBytes(url: string, user = "", password = "", timeoutS = 120): Promise<Buffer> {
  let r: Response;
  try {
    r = await fetch(url, { headers: authHeaders(user, password), signal: AbortSignal.timeout(timeoutS * 1000) });
  } catch (e) {
    throw new Error(errorText(e));
  }
  if (!r.ok) throw new Error(`HTTP Error ${r.status}: ${r.statusText}`);
  return Buffer.from(await r.arrayBuffer());
}

/** Login from env vars wins, otherwise the one in servers.json. */
export function serverAuth(s: ServerConfig): [string, string] {
  const user = (s.user_env && process.env[s.user_env]) || s.user || "";
  const pw = (s.pass_env && process.env[s.pass_env]) || s.password || "";
  return [user, pw];
}

export function dayUrl(template: string, day: number): string {
  return template
    .replaceAll("{Y}", fmtDay(day, "%Y"))
    .replaceAll("{m}", fmtDay(day, "%m"))
    .replaceAll("{d}", fmtDay(day, "%d"));
}

export async function collectRecordings(cfg: AuditConfig, days: number[]): Promise<{ recs: Recording[]; errors: string[] }> {
  const tz = Math.trunc(Number(cfg.timezone_offset_hours ?? 5));
  const jobs: { name: string; url: string; user: string; pw: string }[] = [];
  for (const s of cfg.servers) {
    const [user, pw] = serverAuth(s);
    for (const d of days) jobs.push({ name: s.name, url: dayUrl(s.url, d), user, pw });
  }
  const results = mapOrdered(jobs, 8, async (j) => {
    try {
      return { got: parseListing(await fetchText(j.url, j.user, j.pw), j.url, j.name, tz), err: null as string | null };
    } catch (e) {
      return { got: [] as Recording[], err: (e as Error).message };
    }
  });
  const recs: Recording[] = [];
  const errors: string[] = [];
  for (const p of results) {           // in job order, like pool.map
    const { got, err } = await p;
    recs.push(...got);
    if (err) errors.push(err);
  }
  return { recs, errors };
}

export interface FlagOptions {
  clockTolerance: number;   // minutes
  maxCallMinutes: number;
  minSizeMb: number;
}

export function flagRecording(r: Recording, a: FlagOptions): void {
  if (r.callTime !== null && r.epochTime !== null) {
    if (Math.abs(r.epochTime - r.callTime) / 1000 > a.clockTolerance * 60) r.flags.push("NAME_TIME≠CALL_ID");
  }
  if (r.callTime !== null && r.mtime !== null) {
    const delta = (r.mtime - r.callTime) / 60_000;
    // mtime is normally when the call ended: shortly after the call start
    if (delta < -2 || delta > a.maxCallMinutes) {
      r.flags.push(`FILE_MODIFIED_${delta < 0 ? "BEFORE" : "LATER"}(${Math.trunc(delta)}min)`);
    }
  }
  if (r.callTime === null) r.flags.push("NO_TIME_IN_NAME");
  if (r.size >= 0 && r.size < a.minSizeMb * 1024 * 1024) r.flags.push("TOO_SHORT");
}
