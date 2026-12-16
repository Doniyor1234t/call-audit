/** Shapes the API returns to the browser (no Node imports here: used by client components). */

export type Status = "OK" | "SUSPICIOUS" | "SHORT_CALLS_ONLY" | "OTHER_DATE_ONLY" | "NOT_FOUND" | "NO_PHONE";
export type Counts = Partial<Record<Status, number>>;

export interface JobResult {
  total: number;
  counts: Counts;
  errors: string[];
  recordings: number;
  per_server: Record<string, number>;
  per_operator: Record<string, Counts>;
  operator_from_report: boolean;
  pack_files: number;
}

export interface JobState {
  state: "running" | "done" | "error";
  log: string;
  result: JobResult | null;
}

export interface PackStatus {
  state: "idle" | "running" | "done" | "error";
  done: number;
  total: number;
  name?: string;
  errors?: number;
  error?: string;
}

export interface ServerRow {
  name: string;
  url: string;
  user: string;
  has_password?: boolean;
}

/** colour, label, explanation: the cards and bars on the results */
export const STATUS: Record<Status, [string, string, string]> = {
  OK: ["#C6EFCE", "OK", "Есть действительная запись за период опроса"],
  SUSPICIOUS: ["#FFEB9C", "ПОДОЗРИТЕЛЬНО", "Запись есть, но есть замечания"],
  SHORT_CALLS_ONLY: ["#F8CBAD", "КОРОТКИЕ ЗВОНКИ", "Звонили, но записи слишком короткие"],
  OTHER_DATE_ONLY: ["#F4B084", "ЗАПИСЬ ДРУГОГО ДНЯ", "Запись есть только вне периода опроса"],
  NOT_FOUND: ["#FF9999", "НЕТ ЗАПИСИ", "Записи с этим номером нет"],
  NO_PHONE: ["#D9D9D9", "НЕТ НОМЕРА", "Номер в отчёте не читается"],
};
