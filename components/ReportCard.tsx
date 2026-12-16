"use client";

import { useRef, useState } from "react";

export interface ReportOptions {
  date: string;
  lookback: string;
  minMb: string;
  phoneCol: string;
  dateCol: string;
  endDateCol: string;
  operatorCol: string;
}

interface Props {
  file: File | null;
  onFile: (f: File) => void;
  options: ReportOptions;
  onOptions: (o: ReportOptions) => void;
}

/** 1. The Excel report and the audit options. */
export default function ReportCard({ file, onFile, options, onOptions }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const set = (k: keyof ReportOptions) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onOptions({ ...options, [k]: e.target.value });

  return (
    <div className="card">
      <h2>1. Отчёт Excel</h2>
      <div
        className={`drop${file ? " has" : ""}${over ? " over" : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) onFile(f);
        }}
      >
        {file ? (
          <>📄 <b>{file.name}</b> ({Math.round(file.size / 1024)} КБ) — нажмите, чтобы заменить</>
        ) : (
          <>Перетащите сюда файл .xlsx или <u>нажмите, чтобы выбрать</u></>
        )}
      </div>
      <input
        ref={input} type="file" accept=".xlsx,.xlsm" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }}
      />
      <div className="row" style={{ marginTop: 14 }}>
        <div>
          <label>Дата опроса (только если в отчёте нет столбца с датой)</label>
          <input type="date" value={options.date} onChange={set("date")} />
        </div>
        <div>
          <label>Проверять также предыдущие дни</label>
          <input type="number" min={0} max={90} value={options.lookback} onChange={set("lookback")} />
        </div>
        <div>
          <label>Минимальный размер записи (МБ)</label>
          <input type="number" min={0} step={0.1} value={options.minMb} onChange={set("minMb")} />
        </div>
      </div>
      <details style={{ marginTop: 12 }}>
        <summary>Столбцы (необязательно — определяются автоматически)</summary>
        <div className="row" style={{ marginTop: 10 }}>
          <div>
            <label>Столбец телефона (заголовок или буква)</label>
            <input type="text" placeholder="напр. Телефон или B" value={options.phoneCol} onChange={set("phoneCol")} />
          </div>
          <div>
            <label>Столбец даты начала</label>
            <input type="text" placeholder="авто" value={options.dateCol} onChange={set("dateCol")} />
          </div>
          <div>
            <label>Столбец даты окончания</label>
            <input type="text" placeholder="авто" value={options.endDateCol} onChange={set("endDateCol")} />
          </div>
          <div>
            <label>Столбец оператора</label>
            <input type="text" placeholder="авто" value={options.operatorCol} onChange={set("operatorCol")} />
          </div>
        </div>
      </details>
    </div>
  );
}
