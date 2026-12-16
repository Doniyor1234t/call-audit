/**
 * Download the valid recordings of every report phone and pack them into one ZIP:
 *   2026-09-11/901234567.mp3     one recording -> one file
 *   2026-09-11/902222222_1.mp3   several (recalls) -> numbered in call-time order
 *   2026-09-11/902222222_2.mp3
 */
import fs from "node:fs";
import path from "node:path";
import yazl from "yazl";
import { fmtDay, mapOrdered } from "./py";
import { type AuditConfig, type Recording, fetchBytes, serverAuth } from "./recordings";

export interface PackItem {
  day: number;          // day number of the interview start
  phone: string;
  recs: Recording[];
}

const byCallTime = (a: Recording, b: Recording) =>
  a.callTime === b.callTime ? 0 : a.callTime === null ? -1 : b.callTime === null ? 1 : a.callTime - b.callTime;

/** Path(name).suffix */
function suffix(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 && i < name.length - 1 ? name.slice(i) : "";
}

/** os.path.splitext */
function splitext(p: string): [string, string] {
  const base = p.slice(p.lastIndexOf("/") + 1);
  const i = base.lastIndexOf(".");
  if (i <= 0 || /^\.+$/.test(base.slice(0, i + 1))) return [p, ""];
  const cut = p.length - base.length + i;
  return [p.slice(0, cut), p.slice(cut)];
}

export async function packRecordings(cfg: AuditConfig, items: PackItem[], outZip: string,
  progress?: (done: number, total: number) => void,
  log: (line: string) => void = console.log): Promise<{ files: number; errors: string[] }> {
  const auth = new Map(cfg.servers.map((s) => [s.name, serverAuth(s)]));
  const jobs: [string, Recording][] = [];
  for (const it of items) {
    const recs = [...it.recs].sort(byCallTime);
    const folder = fmtDay(it.day, "%Y-%m-%d");
    recs.forEach((x, i) => {
      const ext = suffix(x.filename).toLowerCase() || ".mp3";
      // 902222222_1.mp3, 902222222_2.mp3 ... by call time
      jobs.push([recs.length === 1 ? `${folder}/${it.phone}${ext}` : `${folder}/${it.phone}_${i + 1}${ext}`, x]);
    });
  }

  await fs.promises.mkdir(path.dirname(outZip), { recursive: true });
  const zip = new yazl.ZipFile();
  const written = new Promise<void>((resolve, reject) => {
    const outStream = fs.createWriteStream(outZip);
    zip.outputStream.pipe(outStream).on("close", resolve).on("error", reject);
  });

  const downloads = mapOrdered(jobs, 6, async ([name, x]) => {
    const [user, pw] = auth.get(x.server) ?? ["", ""];
    try {
      return { name, data: await fetchBytes(x.url, user, pw), err: null as string | null };
    } catch (e) {
      return { name, data: null, err: `${name}: ${x.url} -> ${(e as Error).message}` };
    }
  });

  const errors: string[] = [];
  const used = new Set<string>();
  let done = 0;
  for (const p of downloads) {
    let { name } = await p;
    const { data, err } = await p;
    done++;
    if (err || !data) {
      errors.push(err ?? `${name}: empty`);
    } else {
      const base = name;
      let k = 2;
      while (used.has(name)) {            // two calls in the same second
        const [stem, ext] = splitext(base);
        name = `${stem} (${k})${ext}`;
        k++;
      }
      used.add(name);
      zip.addBuffer(data, name, { compress: false });
    }
    progress?.(done, jobs.length);
  }
  if (errors.length) zip.addBuffer(Buffer.from(errors.join("\n"), "utf8"), "НЕ_СКАЧАНО.txt", { compress: false });
  zip.end();
  await written;
  log(`Архив записей: ${outZip} — файлов ${jobs.length - errors.length}`
    + (errors.length ? `, не скачано ${errors.length}` : ""));
  return { files: jobs.length - errors.length, errors };
}
