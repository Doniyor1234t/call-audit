"use client";

import { useState } from "react";
import { type JobResult, type PackStatus, STATUS, type Status } from "@/lib/api-types";

const STATUSES = Object.keys(STATUS) as Status[];

/** Totals, download buttons and the per-operator table. */
export default function Results({ job, res }: { job: string; res: JobResult }) {
  const [packing, setPacking] = useState(false);
  const [packMsg, setPackMsg] = useState<React.ReactNode>("");

  async function pack() {
    setPacking(true);
    const p: PackStatus = await (await fetch(`/api/pack/${job}`)).json();
    if (p.state === "running") {
      setPackMsg(<><span className="spin" /> Скачиваю записи: {p.done} из {p.total}…</>);
      setTimeout(pack, 1000);
      return;
    }
    setPacking(false);
    if (p.state === "error") { setPackMsg(`Ошибка: ${p.error}`); return; }
    setPackMsg("Готово ✓" + (p.errors ? ` (не скачано: ${p.errors}, см. НЕ_СКАЧАНО.txt в архиве)` : ""));
    window.location.href = `/api/packfile/${job}`;
  }

  const ops = Object.entries(res.per_operator).map(([op, c]) => {
    const tot = Object.values(c).reduce((a, b) => a + (b ?? 0), 0);
    return { op, c, tot, pct: (100 * (tot - (c.OK ?? 0))) / tot };
  }).sort((a, b) => b.pct - a.pct || b.tot - a.tot);

  return (
    <>
      {res.errors.map((e) => <div key={e} className="err">⚠ Сервер не проверен: {e}</div>)}
      <div className="stats">
        {STATUSES.map((k) => {
          const [color, label, text] = STATUS[k];
          const n = res.counts[k] ?? 0;
          if (!n && (k === "NO_PHONE" || k === "OTHER_DATE_ONLY")) return null;
          return (
            <div key={k} className="stat" style={{ background: color }}>
              <b>{n}</b>
              <span><b>{label}</b> · {Math.round((100 * n) / res.total)}%<br />{text}</span>
            </div>
          );
        })}
      </div>
      <div className="actions" style={{ marginBottom: 14 }}>
        <a href={`/api/download/${job}`}><button className="primary">⬇ Скачать результат Excel</button></a>
        <button onClick={pack} disabled={!res.pack_files || packing}>🎧 Скачать записи ZIP ({res.pack_files})</button>
        <span className="muted">{packMsg}</span>
      </div>
      <div className="muted" style={{ margin: "-6px 0 14px" }}>
        {res.total} строк · просмотрено записей: {res.recordings} (
        {Object.entries(res.per_server).map(([k, v]) => `${k}: ${v}`).join(", ")})
      </div>
      <table>
        <thead>
          <tr>
            <th>{res.operator_from_report ? "Оператор" : "Внутр. номер оператора (из записи)"}</th>
            <th>Строк</th><th>OK</th><th>Нарушений</th><th>% нарушений</th><th />
          </tr>
        </thead>
        <tbody>
          {ops.map(({ op, c, tot, pct }) => (
            <tr key={op}>
              <td>{op}</td>
              <td>{tot}</td>
              <td>{c.OK ?? 0}</td>
              <td>{tot - (c.OK ?? 0)}</td>
              <td><b style={{ color: pct >= 30 ? "#b91c1c" : "inherit" }}>{pct.toFixed(1)}%</b></td>
              <td>
                <div className="bar">
                  {STATUSES.filter((k) => c[k]).map((k) => (
                    <div key={k} style={{ width: `${(100 * c[k]!) / tot}%`, background: STATUS[k][0] }}
                      title={`${STATUS[k][1]}: ${c[k]}`} />
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
