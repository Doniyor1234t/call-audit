"use client";

import { useEffect, useRef, useState } from "react";
import ReportCard, { type ReportOptions } from "@/components/ReportCard";
import ServersCard, { type EditableServer, toEditable } from "@/components/ServersCard";
import Results from "@/components/Results";
import type { JobState, ServerRow } from "@/lib/api-types";

export default function Page() {
  const [file, setFile] = useState<File | null>(null);
  const [options, setOptions] = useState<ReportOptions>({
    date: "", lookback: "14", minMb: "1", phoneCol: "", dateCol: "", endDateCol: "", operatorCol: "",
  });
  const [servers, setServers] = useState<EditableServer[]>([]);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<React.ReactNode>("");
  const [job, setJob] = useState<{ id: string; state: JobState } | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    fetch("/api/config").then((r) => r.json())
      .then((cfg: { servers: ServerRow[] }) => setServers(cfg.servers.map(toEditable)));
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = 1e9;
  }, [job?.state.log]);

  async function run() {
    if (!file) { alert("Сначала выберите отчёт Excel."); return; }
    const params = {
      filename: file.name, date: options.date, lookback: options.lookback, min_mb: options.minMb,
      phone_col: options.phoneCol, date_col: options.dateCol, end_date_col: options.endDateCol,
      operator_col: options.operatorCol,
      servers: servers.map(({ name, url, user, password }) => ({ name, url, user, password })),
    };
    const form = new FormData();
    form.append("params", JSON.stringify(params));
    form.append("file", file);
    setRunning(true);
    setStatus(<><span className="spin" /> Загрузка…</>);
    setJob(null);
    setLogOpen(false);
    const r = await fetch("/api/run", { method: "POST", body: form });
    const d = await r.json();
    if (!r.ok) { setStatus(d.error); setRunning(false); return; }
    poll(d.job);
  }

  async function poll(id: string) {
    const d: JobState = await (await fetch(`/api/job/${id}`)).json();
    setJob({ id, state: d });
    if (d.state === "running") {
      setStatus(<><span className="spin" /> Проверяю записи на серверах…</>);
      setTimeout(() => poll(id), 800);
      return;
    }
    setRunning(false);
    if (d.state === "error") {
      setStatus("Остановлено — см. журнал");
      setLogOpen(true);
      return;
    }
    setStatus("Готово ✓");
  }

  const st = job?.state;
  return (
    <main>
      <h1>Проверка звонков</h1>
      <p className="sub">Сверяет каждый номер из отчёта операторов с записями разговоров на серверах.</p>

      <ReportCard file={file} onFile={setFile} options={options} onOptions={setOptions} />
      <ServersCard servers={servers} onChange={setServers} />

      <div className="card">
        <div className="actions">
          <button className="primary" onClick={run} disabled={running}>▶ Начать проверку</button>
          <span className="muted">{status}</span>
        </div>
      </div>

      {job && st && (
        <div className="card">
          <h2>Результат</h2>
          {st.state === "error" && (
            <div className="err">{st.log.trim().split("\n").slice(-3).join(" ")}</div>
          )}
          {st.state === "done" && st.result && <Results job={job.id} res={st.result} />}
          <details style={{ marginTop: 12 }} open={logOpen} onToggle={(e) => setLogOpen(e.currentTarget.open)}>
            <summary>Журнал</summary>
            <pre ref={logRef}>{st.log}</pre>
          </details>
        </div>
      )}
    </main>
  );
}
