import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { type IncomingServer, mergeServers } from "@/lib/config";
import { type RunParams, WORK, startJob } from "@/lib/jobs";

export const dynamic = "force-dynamic";

/** Upload the report (multipart: file + params JSON) and start the audit. */
export async function POST(req: Request) {
  let form: FormData;
  let params: RunParams & { servers?: IncomingServer[] };
  try {
    form = await req.formData();
    params = JSON.parse(String(form.get("params") ?? "{}"));
  } catch {
    return NextResponse.json({ error: "Неверные параметры" }, { status: 400 });
  }
  const file = form.get("file");
  const data = file instanceof Blob ? Buffer.from(await file.arrayBuffer()) : Buffer.alloc(0);
  if (data.subarray(0, 2).toString("latin1") !== "PK") {
    return NextResponse.json({ error: "Загрузите файл Excel .xlsx "
      + "(старый .xls: откройте в Excel и сохраните как .xlsx)" }, { status: 400 });
  }
  const servers = mergeServers(params.servers ?? []);
  if (!servers.length) return NextResponse.json({ error: "Добавьте хотя бы один сервер" }, { status: 400 });

  const id = randomUUID().replace(/-/g, "").slice(0, 16);
  const filename = params.filename || "report.xlsx";
  const rawStem = path.basename(filename, path.extname(filename));
  const stem = Array.from(rawStem.replace(/[^\p{L}\p{N}_\-. ]/gu, "_")).slice(0, 80).join("") || "report";
  const dir = path.join(WORK, id);
  await fs.promises.mkdir(dir, { recursive: true });
  const report = path.join(dir, `${stem}.xlsx`);
  await fs.promises.writeFile(report, data);
  startJob(id, report, stem, params, servers);
  return NextResponse.json({ job: id });
}
