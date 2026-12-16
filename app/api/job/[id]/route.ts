import { NextResponse } from "next/server";
import { JOBS } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const j = JOBS.get((await params).id);
  if (!j) return NextResponse.json({ error: "не найдено" }, { status: 404 });
  let result = null;
  if (j.result) {
    // paths, recording objects and passwords stay on the server
    const { out: _o, pack: _p, cfg: _c, ...rest } = j.result;
    result = rest;
  }
  return NextResponse.json({ state: j.state, log: j.log.join(""), result });
}
