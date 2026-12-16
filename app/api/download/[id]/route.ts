import fs from "node:fs";
import { NextResponse } from "next/server";
import { JOBS } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const j = JOBS.get((await params).id);
  if (!j?.result) return NextResponse.json({ error: "не найдено" }, { status: 404 });
  const data = await fs.promises.readFile(j.result.out);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(j.name)}`,
    },
  });
}
