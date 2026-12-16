import fs from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { JOBS } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = JOBS.get((await params).id)?.pack;
  if (p?.state !== "done" || !p.path || !p.name) return NextResponse.json({ error: "не найдено" }, { status: 404 });
  const size = (await fs.promises.stat(p.path)).size;
  return new Response(Readable.toWeb(fs.createReadStream(p.path)) as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(p.name)}`,
    },
  });
}
