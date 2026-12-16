/** servers.json: the recording servers and their logins. Passwords never go to the browser. */
import fs from "node:fs";
import path from "node:path";
import type { AuditConfig, ServerConfig } from "./recordings";

export const CONFIG_PATH = process.env.CALL_AUDIT_CONFIG || path.join(process.cwd(), "servers.json");

export const DEFAULT_CONFIG: AuditConfig = {
  timezone_offset_hours: 5,
  servers: [
    { name: "server1", url: "http://192.168.1.254/records/{Y}/{m}/{d}/" },
    {
      name: "server2", url: "http://192.168.1.250/recordings/{Y}/{m}/{d}/",
      user: "dialer", password: "passw0rd", user_env: "SERVER2_USER", pass_env: "SERVER2_PASS",
    },
  ],
};

export function loadConfig(file = CONFIG_PATH): AuditConfig {
  // runtime file next to the app, not part of the build
  return fs.existsSync(/*turbopackIgnore: true*/ file)
    ? JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8")) : DEFAULT_CONFIG;
}

export interface PublicServer {
  name: string;
  url: string;
  user: string;
  has_password: boolean;
}

/** Config for the browser: only whether a password is set, never the password. */
export function publicConfig(): { timezone_offset_hours: number; servers: PublicServer[] } {
  const cfg = loadConfig();
  return {
    timezone_offset_hours: cfg.timezone_offset_hours ?? 5,
    servers: cfg.servers.map((s) => ({ name: s.name ?? "", url: s.url ?? "", user: s.user ?? "", has_password: !!s.password })),
  };
}

export interface IncomingServer {
  name?: string;
  url?: string;
  user?: string;
  password?: string;
}

/** Servers from the browser; a blank password keeps the saved one. */
export function mergeServers(incoming: IncomingServer[]): ServerConfig[] {
  const saved = new Map(loadConfig().servers.map((s) => [s.name, s]));
  const result: ServerConfig[] = [];
  for (const s of incoming) {
    const name = (s.name ?? "").trim() || `server${result.length + 1}`;
    let url = (s.url ?? "").trim();
    if (!url) continue;
    if (!url.includes("{Y}")) url = url.replace(/\/+$/, "") + "/{Y}/{m}/{d}/";
    const entry: ServerConfig = { name, url };
    const user = (s.user ?? "").trim();
    if (user) {
      entry.user = user;
      entry.password = s.password || saved.get(name)?.password || "";
    }
    result.push(entry);
  }
  return result;
}

export function saveServers(servers: ServerConfig[]): void {
  const cfg = loadConfig();
  cfg.servers = servers;
  fs.writeFileSync(/*turbopackIgnore: true*/ CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf8");
}
