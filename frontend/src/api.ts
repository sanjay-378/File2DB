import axios from "axios";

export const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export const api = axios.create({ baseURL: API_BASE });

const TOKEN_KEY = "file2db_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}
export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/** Turn any API/network failure into a short, human message. */
export function errorMessage(err: unknown, fallback = "Something went wrong."): string {
  if (axios.isAxiosError(err)) {
    if (!err.response) return "Cannot reach the File2DB server. Is the backend running?";
    const detail = (err.response.data as { detail?: unknown } | undefined)?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && (detail[0] as { msg?: string })?.msg) {
      return String((detail[0] as { msg?: string }).msg);
    }
    if (err.response.status === 401) return "Your session expired. Please log in again.";
  }
  return fallback;
}

/* ---------------------------------- types --------------------------------- */

export type User = { id: number; name: string; email: string };

export type ConnectionRecord = {
  id: number;
  name: string;
  engine: string;
  host: string;
  port: number;
  username: string;
  created_at: string;
};

/** Credentials sent to the backend: either a saved connection or raw values. */
export type Creds = {
  connection_id?: number | null;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
};

export type ColumnInfo = { name: string; source: string; type: string };

export type SheetInfo = {
  name: string | null;
  table: string;
  columns: ColumnInfo[];
  preview: string[][];
  row_count: number;
};

export type AnalyzedFile = {
  file_id?: string;
  filename: string;
  size?: number;
  ext?: string;
  sheets?: SheetInfo[];
  error?: string;
};

export type FileProgress = {
  file_id: string;
  filename: string;
  sheet: string | null;
  table: string;
  mode: string;
  total_rows: number;
  rows_processed: number;
  rows_imported: number;
  rows_failed: number;
  status: "pending" | "running" | "completed" | "failed";
  error: string | null;
  row_errors: { row: number; column: string; value: string; error: string }[];
  percent: number;
};

export type JobStatus = {
  id: number;
  database_name: string;
  status: "running" | "completed" | "partial" | "failed";
  current_file: string | null;
  files_total: number;
  files_done: number;
  files_succeeded: number;
  files_failed: number;
  rows_processed: number;
  rows_imported: number;
  rows_failed: number;
  duration_seconds: number;
  created_at?: string | null;
  files: FileProgress[];
};

export type ImportItem = {
  file_id: string;
  filename: string;
  sheet: string | null;
  table: string;
  mode: "create" | "replace" | "append";
};

/* --------------------------------- calls ---------------------------------- */

export const authApi = {
  register: (name: string, email: string, password: string) =>
    api.post<{ access_token: string; user: User }>("/api/auth/register", {
      name,
      email,
      password,
    }),
  login: (email: string, password: string) =>
    api.post<{ access_token: string; user: User }>("/api/auth/login", { email, password }),
  me: () => api.get<User>("/api/auth/me"),
};

export const sqliteApi = {
  test: (creds: Creds) => api.post<{ ok: boolean; message: string }>("/api/sqlite/test", creds),
  databases: (creds: Creds) => api.post<{ databases: string[] }>("/api/sqlite/databases", creds),
  createDatabase: (creds: Creds, name: string) =>
    api.post<{ ok: boolean; database: string }>("/api/sqlite/database/create", { ...creds, name }),
  tables: (creds: Creds, database: string) =>
    api.post<{ tables: string[] }>("/api/sqlite/tables", creds, { params: { database } }),
};

export const connectionsApi = {
  list: () => api.get<ConnectionRecord[]>("/api/connections"),
  create: (body: {
    name: string;
    host: string;
    port: number;
    username: string;
    password: string;
  }) => api.post<ConnectionRecord>("/api/connections", body),
  remove: (id: number) => api.delete(`/api/connections/${id}`),
};

export const importApi = {
  analyze: (files: File[]) => {
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    return api.post<{ files: AnalyzedFile[] }>("/api/import/analyze", form);
  },
  start: (creds: Creds, database: string, items: ImportItem[]) =>
    api.post<{ job_id: number }>("/api/import", { ...creds, database, items }),
  list: () => api.get<{ imports: JobStatus[] }>("/api/imports"),
  get: (id: number) => api.get<JobStatus>(`/api/imports/${id}`),
};

/* -------------------------------- helpers --------------------------------- */

export function formatBytes(bytes = 0): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatNumber(n = 0): string {
  return n.toLocaleString("en-US");
}

export function formatDuration(seconds = 0): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
