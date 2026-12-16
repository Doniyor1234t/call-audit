import { NextResponse } from "next/server";
import { type IncomingServer, mergeServers, publicConfig, saveServers } from "@/lib/config";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(publicConfig());
}

export async function POST(req: Request) {
  const data = (await req.json().catch(() => ({}))) as { servers?: IncomingServer[] };
  const servers = mergeServers(data.servers ?? []);
  if (!servers.length) return NextResponse.json({ error: "Добавьте хотя бы один сервер" }, { status: 400 });
  saveServers(servers);
  return NextResponse.json(publicConfig());
}
