import { NextResponse } from "next/server";
import { startPack } from "@/lib/jobs";

export const dynamic = "force-dynamic";

/** Starts packing the recordings on the first call; later calls report progress. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = startPack((await params).id);
  if (!p) return NextResponse.json({ error: "не найдено" }, { status: 404 });
  const { path: _path, ...pub } = p;
  return NextResponse.json(pub);
}
