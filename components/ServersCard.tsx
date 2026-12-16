"use client";

import { useState } from "react";
import type { ServerRow } from "@/lib/api-types";

/** A server row being edited: the password field is only sent when typed. */
export interface EditableServer extends ServerRow {
  key: number;
  password: string;
}

let nextKey = 1;
export const toEditable = (s: ServerRow): EditableServer => ({ ...s, password: "", key: nextKey++ });

interface Props {
  servers: EditableServer[];
  onChange: (s: EditableServer[]) => void;
}

/** 2. Recording servers: name, folder address with {Y}/{m}/{d}, login. */
export default function ServersCard({ servers, onChange }: Props) {
  const [msg, setMsg] = useState("");

  const update = (key: number, patch: Partial<EditableServer>) =>
    onChange(servers.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  async function save() {
    const r = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ servers: servers.map(({ name, url, user, password }) => ({ name, url, user, password })) }),
    });
    const d = await r.json();
    if (!r.ok) { setMsg(d.error); return; }
    onChange((d.servers as ServerRow[]).map(toEditable));
    setMsg("Сохранено ✓");
    setTimeout(() => setMsg(""), 2500);
  }

  return (
    <div className="card">
      <h2>2. Серверы записей</h2>
      <table>
        <thead>
          <tr>
            <th style={{ width: "14%" }}>Название</th>
            <th>Адрес папки &nbsp;<span className="muted" style={{ fontWeight: 400 }}>({"{Y}/{m}/{d}"} = дата)</span></th>
            <th style={{ width: "14%" }}>Логин</th>
            <th style={{ width: "16%" }}>Пароль</th>
            <th style={{ width: 36 }} />
          </tr>
        </thead>
        <tbody>
          {servers.map((s) => (
            <tr key={s.key}>
              <td><input type="text" value={s.name} onChange={(e) => update(s.key, { name: e.target.value })} /></td>
              <td>
                <input type="text" value={s.url} placeholder="http://192.168.1.x/records/{Y}/{m}/{d}/"
                  onChange={(e) => update(s.key, { url: e.target.value })} />
              </td>
              <td><input type="text" value={s.user} placeholder="нет" onChange={(e) => update(s.key, { user: e.target.value })} /></td>
              <td>
                <input type="password" value={s.password} placeholder={s.has_password ? "сохранён ••••" : "нет"}
                  autoComplete="new-password" onChange={(e) => update(s.key, { password: e.target.value })} />
              </td>
              <td>
                <button className="x" title="Удалить" onClick={() => onChange(servers.filter((x) => x.key !== s.key))}>×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="actions" style={{ marginTop: 10 }}>
        <button onClick={() => onChange([...servers, toEditable({ name: `server${servers.length + 1}`, url: "", user: "" })])}>
          + Добавить сервер
        </button>
        <button onClick={save}>Сохранить список серверов</button>
        <span className="muted">{msg}</span>
      </div>
    </div>
  );
}
