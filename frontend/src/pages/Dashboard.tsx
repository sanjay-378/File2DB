import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Database,
  FileUp,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Rows3,
  Server,
  Table2,
  Trash2,
} from "lucide-react";
import {
  connectionsApi,
  errorMessage,
  formatDuration,
  formatNumber,
  importApi,
  sqliteApi,
  type AnalyzedFile,
  type ConnectionRecord,
  type Creds,
  type ImportItem,
  type JobStatus,
} from "../api";
import { useAuth } from "../auth";
import Navbar, { type DashboardTab } from "../components/Navbar";
import MySQLConnection from "../components/MySQLConnection";
import FileUpload from "../components/FileUpload";
import ImportProgress from "../components/ImportProgress";
import { useToast } from "../toast";

type Step = "connection" | "database" | "upload" | "configure" | "progress";

/** One import target: a CSV file, or one selected sheet of an Excel file. */
type Target = {
  key: string;
  fileIndex: number;
  sheetIndex: number;
  selected: boolean;
  table: string;
  mode: "create" | "replace" | "append";
};

const STEPS: { key: Step; label: string }[] = [
  { key: "connection", label: "Connection" },
  { key: "database", label: "Database" },
  { key: "upload", label: "Files" },
  { key: "configure", label: "Preview & tables" },
  { key: "progress", label: "Import" },
];

function Section({
  title,
  subtitle,
  children,
  action,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">{title}</h2>
          {subtitle && <p className="mt-1 text-sm text-slate-400">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Database;
  label: string;
  value: string;
}) {
  return (
    <div className="card flex items-center gap-4 p-5">
      <span className="grid h-10 w-10 place-items-center rounded-lg border border-ink-700 bg-ink-850">
        <Icon className="h-4 w-4 text-brand-400" />
      </span>
      <div>
        <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
        <p className="mt-0.5 font-mono text-xl text-white">{value}</p>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: JobStatus["status"] }) {
  const map: Record<JobStatus["status"], string> = {
    running: "bg-ink-800 text-slate-300",
    completed: "bg-brand-500/10 text-brand-400",
    partial: "bg-amber-500/10 text-amber-300",
    failed: "bg-red-500/10 text-red-300",
  };
  const label: Record<JobStatus["status"], string> = {
    running: "Running",
    completed: "Completed",
    partial: "Partial",
    failed: "Failed",
  };
  return <span className={`badge ${map[status]}`}>{label[status]}</span>;
}

export default function Dashboard() {
  const { user } = useAuth();
  const toast = useToast();

  const [tab, setTab] = useState<DashboardTab>("dashboard");
  const [wizard, setWizard] = useState(false);
  const [step, setStep] = useState<Step>("connection");

  const [connections, setConnections] = useState<ConnectionRecord[]>([]);
  const [imports, setImports] = useState<JobStatus[]>([]);
  const [openJob, setOpenJob] = useState<JobStatus | null>(null);

  // Wizard state
  const [creds, setCreds] = useState<Creds | null>(null);
  const [credsLabel, setCredsLabel] = useState("");
  const [databases, setDatabases] = useState<string[]>([]);
  const [database, setDatabase] = useState("");
  const [newDatabase, setNewDatabase] = useState("");
  const [loadingDatabases, setLoadingDatabases] = useState(false);
  const [creatingDatabase, setCreatingDatabase] = useState(false);
  const [existingTables, setExistingTables] = useState<string[]>([]);

  const [files, setFiles] = useState<AnalyzedFile[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [targets, setTargets] = useState<Target[]>([]);
  const [previewKey, setPreviewKey] = useState<string | null>(null);

  const [job, setJob] = useState<JobStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const pollRef = useRef<number | null>(null);

  /* ------------------------------- data loads ------------------------------ */

  const loadConnections = useCallback(async () => {
    try {
      const res = await connectionsApi.list();
      setConnections(res.data);
    } catch (err) {
      toast("error", errorMessage(err, "Could not load connections."));
    }
  }, [toast]);

  const loadImports = useCallback(async () => {
    try {
      const res = await importApi.list();
      setImports(res.data.imports);
    } catch (err) {
      toast("error", errorMessage(err, "Could not load import history."));
    }
  }, [toast]);

  useEffect(() => {
    void loadConnections();
    void loadImports();
  }, [loadConnections, loadImports]);

  const stats = useMemo(() => {
    const rows = imports.reduce((sum, j) => sum + (j.rows_imported ?? 0), 0);
    return { connections: connections.length, imports: imports.length, rows };
  }, [connections, imports]);

  /* -------------------------------- wizard -------------------------------- */

  function startWizard() {
    setWizard(true);
    setStep("connection");
    setCreds(null);
    setCredsLabel("");
    setDatabases([]);
    setDatabase("");
    setNewDatabase("");
    setExistingTables([]);
    setFiles([]);
    setTargets([]);
    setPreviewKey(null);
    setJob(null);
  }

  async function useCreds(next: Creds, label: string) {
    setCreds(next);
    setCredsLabel(label);
    setStep("database");
    setLoadingDatabases(true);
    setDatabases([]);
    try {
      const res = await sqliteApi.databases(next);
      setDatabases(res.data.databases);
    } catch (err) {
      toast("error", errorMessage(err, "Could not list databases."));
    } finally {
      setLoadingDatabases(false);
    }
  }

  async function createDatabase() {
    if (!creds || !newDatabase.trim()) return;
    setCreatingDatabase(true);
    try {
      const res = await sqliteApi.createDatabase(creds, newDatabase.trim());
      toast("success", `Database "${res.data.database}" created.`);
      setDatabases((d) => Array.from(new Set([...d, res.data.database])).sort());
      setDatabase(res.data.database);
      setNewDatabase("");
    } catch (err) {
      toast("error", errorMessage(err, "Could not create the database."));
    } finally {
      setCreatingDatabase(false);
    }
  }

  async function goToUpload() {
    if (!creds || !database) return;
    setStep("upload");
    try {
      const res = await sqliteApi.tables(creds, database);
      setExistingTables(res.data.tables);
    } catch {
      setExistingTables([]);
    }
  }

  async function addFiles(incoming: File[]) {
    setAnalyzing(true);
    try {
      const res = await importApi.analyze(incoming);
      setFiles((prev) => [...prev, ...res.data.files]);
      const failed = res.data.files.filter((f) => f.error);
      if (failed.length) toast("error", `${failed.length} file(s) could not be read.`);
    } catch (err) {
      toast("error", errorMessage(err, "Could not analyze the files."));
    } finally {
      setAnalyzing(false);
    }
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }

  function goToConfigure() {
    const next: Target[] = [];
    files.forEach((file, fileIndex) => {
      if (file.error || !file.sheets) return;
      file.sheets.forEach((sheet, sheetIndex) => {
        next.push({
          key: `${fileIndex}:${sheetIndex}`,
          fileIndex,
          sheetIndex,
          selected: true,
          table: sheet.table,
          mode: "create",
        });
      });
    });
    if (!next.length) {
      toast("error", "Add at least one readable file first.");
      return;
    }
    setTargets(next);
    setPreviewKey(next[0].key);
    setStep("configure");
  }

  const patchTarget = (key: string, patch: Partial<Target>) =>
    setTargets((ts) => ts.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  async function startImport() {
    if (!creds || !database) return;
    const selected = targets.filter((t) => t.selected);
    if (!selected.length) {
      toast("error", "Select at least one table to import.");
      return;
    }
    const items: ImportItem[] = selected.map((t) => {
      const file = files[t.fileIndex];
      const sheet = file.sheets![t.sheetIndex];
      return {
        file_id: file.file_id!,
        filename: file.filename,
        sheet: sheet.name,
        table: t.table.trim(),
        mode: t.mode,
      };
    });

    setStarting(true);
    try {
      const res = await importApi.start(creds, database, items);
      setStep("progress");
      pollJob(res.data.job_id);
    } catch (err) {
      toast("error", errorMessage(err, "Could not start the import."));
    } finally {
      setStarting(false);
    }
  }

  function pollJob(id: number) {
    const tick = async () => {
      try {
        const res = await importApi.get(id);
        setJob(res.data);
        if (res.data.status !== "running") {
          if (pollRef.current) window.clearInterval(pollRef.current);
          pollRef.current = null;
          void loadImports();
          toast(
            res.data.status === "completed" ? "success" : "info",
            res.data.status === "completed"
              ? "Import finished successfully."
              : "Import finished with some failures.",
          );
        }
      } catch {
        /* keep polling; a transient error should not break the view */
      }
    };
    void tick();
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(tick, 900);
  }

  useEffect(
    () => () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    },
    [],
  );

  async function openImport(id: number) {
    try {
      const res = await importApi.get(id);
      setOpenJob(res.data);
    } catch (err) {
      toast("error", errorMessage(err, "Could not load this import."));
    }
  }

  async function removeConnection(id: number) {
    try {
      await connectionsApi.remove(id);
      toast("success", "Connection removed.");
      void loadConnections();
    } catch (err) {
      toast("error", errorMessage(err, "Could not remove the connection."));
    }
  }

  /* --------------------------------- views -------------------------------- */

  const previewTarget = targets.find((t) => t.key === previewKey) ?? null;
  const previewSheet = previewTarget
    ? files[previewTarget.fileIndex]?.sheets?.[previewTarget.sheetIndex]
    : null;

  return (
    <div className="min-h-screen bg-ink-950">
      <Navbar
        tab={tab}
        onTab={(t) => {
          setTab(t);
          setWizard(false);
          setOpenJob(null);
          if (t === "imports") void loadImports();
          if (t === "connections") void loadConnections();
        }}
      />

      <main className="mx-auto max-w-[1400px] px-4 py-8 sm:px-6">
        {/* ------------------------------ wizard ----------------------------- */}
        {wizard ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button className="btn-ghost" onClick={() => setWizard(false)}>
                <ArrowLeft className="h-4 w-4" /> Back to Dashboard
              </button>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {STEPS.map((s, i) => {
                  const active = s.key === step;
                  const done = STEPS.findIndex((x) => x.key === step) > i;
                  return (
                    <span
                      key={s.key}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 ${
                        active
                          ? "border-brand-500/40 bg-brand-500/10 text-brand-400"
                          : done
                            ? "border-ink-700 bg-ink-850 text-slate-300"
                            : "border-ink-800 text-slate-500"
                      }`}
                    >
                      {done ? <Check className="h-3 w-3" /> : <span className="font-mono">{i + 1}</span>}
                      {s.label}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Step: connection */}
            {step === "connection" && (
              <Section
                title="Choose SQLite storage"
                subtitle="Use the local SQLite database with no server credentials."
              >
                <div className="grid gap-5 lg:grid-cols-2">
                  <div className="card p-5">
                    <div className="mb-4 flex items-center gap-2">
                      <Server className="h-4 w-4 text-brand-400" />
                      <h3 className="text-sm font-semibold text-white">Saved connections</h3>
                    </div>
                    {connections.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        No saved connections yet. Add one on the right.
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {connections.map((c) => (
                          <li
                            key={c.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-ink-700 bg-ink-850/60 px-4 py-3"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-slate-100">{c.name}</p>
                              <p className="font-mono text-xs text-slate-500">
                                {c.username}@{c.host}:{c.port}
                              </p>
                            </div>
                            <button
                              className="btn-primary px-3 py-1.5"
                              onClick={() => useCreds({ connection_id: c.id }, c.name)}
                            >
                              Use <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <MySQLConnection
                    onTested={(c) => useCreds(c, "Local SQLite")}
                  />
                </div>
              </Section>
            )}

            {/* Step: database */}
            {step === "database" && (
              <Section
                title="Select a database"
                subtitle={`Using ${credsLabel}. Pick an existing SQLite database or create a new one.`}
              >
                <div className="grid gap-5 lg:grid-cols-2">
                  <div className="card p-5">
                    <div className="mb-4 flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-white">Existing databases</h3>
                      <button
                        className="btn-ghost px-2.5 py-1.5"
                        onClick={() => creds && useCreds(creds, credsLabel)}
                        title="Refresh"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {loadingDatabases ? (
                      <p className="flex items-center gap-2 text-sm text-slate-400">
                        <Loader2 className="h-4 w-4 animate-spin" /> Loading databases…
                      </p>
                    ) : (
                      <div className="scroll-thin max-h-72 space-y-1.5 overflow-auto pr-1">
                        {databases.map((d) => (
                          <button
                            key={d}
                            onClick={() => setDatabase(d)}
                            className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${
                              database === d
                                ? "border-brand-500/40 bg-brand-500/10 text-brand-300"
                                : "border-ink-700 bg-ink-850/50 text-slate-300 hover:border-ink-600"
                            }`}
                          >
                            <Database className="h-3.5 w-3.5" />
                            <span className="font-mono text-xs">{d}</span>
                          </button>
                        ))}
                        {!databases.length && (
                          <p className="text-sm text-slate-500">No databases available.</p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="card p-5">
                    <h3 className="mb-4 text-sm font-semibold text-white">Create a new database</h3>
                    <label className="label">Database name</label>
                    <input
                      className="input"
                      placeholder="my_imports"
                      value={newDatabase}
                      onChange={(e) => setNewDatabase(e.target.value)}
                    />
                    <p className="mt-2 text-xs text-slate-500">
                      Letters, numbers and underscores only. Must start with a letter or underscore.
                    </p>
                    <button
                      className="btn-ghost mt-4"
                      onClick={createDatabase}
                      disabled={creatingDatabase || !newDatabase.trim()}
                    >
                      {creatingDatabase ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      Create database
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <button className="btn-ghost" onClick={() => setStep("connection")}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </button>
                  <button className="btn-primary" onClick={goToUpload} disabled={!database}>
                    Continue with {database || "…"} <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </Section>
            )}

            {/* Step: upload */}
            {step === "upload" && (
              <Section
                title="Upload files"
                subtitle={`Files will be imported into ${database}. CSV and Excel are supported.`}
              >
                <FileUpload
                  files={files}
                  analyzing={analyzing}
                  onAdd={addFiles}
                  onRemove={removeFile}
                />
                <div className="flex items-center justify-between gap-3">
                  <button className="btn-ghost" onClick={() => setStep("database")}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </button>
                  <button
                    className="btn-primary"
                    onClick={goToConfigure}
                    disabled={analyzing || !files.some((f) => !f.error)}
                  >
                    Preview & configure <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </Section>
            )}

            {/* Step: configure */}
            {step === "configure" && (
              <Section
                title="Preview and table names"
                subtitle="Check the detected columns, then set a table name and import mode for each target."
              >
                <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                  <div className="card divide-y divide-ink-800">
                    {targets.map((t) => {
                      const file = files[t.fileIndex];
                      const sheet = file.sheets![t.sheetIndex];
                      const exists = existingTables.includes(t.table.trim());
                      return (
                        <div key={t.key} className="p-4">
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={t.selected}
                              onChange={(e) => patchTarget(t.key, { selected: e.target.checked })}
                              className="mt-1 h-4 w-4 accent-brand-500"
                            />
                            <div className="min-w-0 flex-1">
                              <button
                                onClick={() => setPreviewKey(t.key)}
                                className="block w-full text-left"
                              >
                                <p className="truncate text-sm font-medium text-slate-100">
                                  {file.filename}
                                  {sheet.name && (
                                    <span className="text-slate-500"> · sheet “{sheet.name}”</span>
                                  )}
                                </p>
                                <p className="text-xs text-slate-500">
                                  {formatNumber(sheet.row_count)} rows ·{" "}
                                  {sheet.columns.length} columns
                                  {previewKey === t.key && (
                                    <span className="text-brand-400"> · previewing</span>
                                  )}
                                </p>
                              </button>

                              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                                <div>
                                  <label className="label">Table name</label>
                                  <input
                                    className="input font-mono text-xs"
                                    value={t.table}
                                    onChange={(e) => patchTarget(t.key, { table: e.target.value })}
                                  />
                                </div>
                                <div>
                                  <label className="label">Mode</label>
                                  <select
                                    className="input"
                                    value={t.mode}
                                    onChange={(e) =>
                                      patchTarget(t.key, { mode: e.target.value as Target["mode"] })
                                    }
                                  >
                                    <option value="create">Create new table</option>
                                    <option value="replace">Replace existing table</option>
                                    <option value="append">Append to existing table</option>
                                  </select>
                                </div>
                              </div>

                              {exists && t.mode === "create" && (
                                <p className="mt-2 text-xs text-amber-300">
                                  A table named {t.table} already exists — choose Replace or Append.
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="card p-5">
                    {previewSheet ? (
                      <>
                        <div className="mb-4 flex items-center gap-2">
                          <Table2 className="h-4 w-4 text-brand-400" />
                          <h3 className="text-sm font-semibold text-white">
                            {files[previewTarget!.fileIndex].filename}
                            {previewSheet.name && ` · ${previewSheet.name}`}
                          </h3>
                        </div>
                        <div className="scroll-thin max-h-[28rem] overflow-auto rounded-lg border border-ink-800">
                          <table className="min-w-full text-left text-xs">
                            <thead className="sticky top-0 bg-ink-850">
                              <tr>
                                {previewSheet.columns.map((c) => (
                                  <th key={c.name} className="whitespace-nowrap px-3 py-2">
                                    <span className="block font-mono text-slate-200">{c.name}</span>
                                    <span className="block text-[10px] font-normal uppercase tracking-wide text-brand-400">
                                      {c.type}
                                    </span>
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="font-mono text-slate-400">
                              {previewSheet.preview.map((row, i) => (
                                <tr key={i} className="border-t border-ink-800">
                                  {row.map((cell, j) => (
                                    <td key={j} className="whitespace-nowrap px-3 py-1.5">
                                      {cell === "" ? (
                                        <span className="text-slate-600">NULL</span>
                                      ) : (
                                        cell
                                      )}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <p className="mt-2 text-xs text-slate-500">
                          Showing the first {previewSheet.preview.length} rows.
                        </p>
                      </>
                    ) : (
                      <p className="text-sm text-slate-500">Select a file to preview it.</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <button className="btn-ghost" onClick={() => setStep("upload")}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </button>
                  <button className="btn-primary" onClick={startImport} disabled={starting}>
                    {starting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileUp className="h-4 w-4" />
                    )}
                    Import All
                  </button>
                </div>
              </Section>
            )}

            {/* Step: progress / result */}
            {step === "progress" && (
              <Section title="Import" subtitle={`Target database: ${database}`}>
                {job ? (
                  <div className="card p-5">
                    <ImportProgress job={job} />
                    {job.status !== "running" && (
                      <div className="mt-6 flex flex-wrap gap-3 border-t border-ink-800 pt-5">
                        <button
                          className="btn-ghost"
                          onClick={() => {
                            setTab("imports");
                            setWizard(false);
                            void loadImports();
                          }}
                        >
                          View Tables & history
                        </button>
                        <button className="btn-primary" onClick={() => setWizard(false)}>
                          Back to Dashboard
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="flex items-center gap-2 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" /> Starting import…
                  </p>
                )}
              </Section>
            )}
          </div>
        ) : (
          <>
            {/* ----------------------------- dashboard ---------------------------- */}
            {tab === "dashboard" && (
              <div className="space-y-8">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-white">
                    Welcome back{user ? `, ${user.name.split(" ")[0]}` : ""}
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-400">
                    Import your files directly into SQLite.
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <StatCard icon={Server} label="Connections" value={formatNumber(stats.connections)} />
                  <StatCard icon={Layers} label="Imports" value={formatNumber(stats.imports)} />
                  <StatCard icon={Rows3} label="Rows Imported" value={formatNumber(stats.rows)} />
                </div>

                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  className="card flex flex-wrap items-center justify-between gap-4 p-6"
                >
                  <div>
                    <h2 className="text-base font-semibold text-white">New Import</h2>
                    <p className="mt-1 text-sm text-slate-400">
                      Connect to SQLite, upload CSV or Excel files, and import them into tables.
                    </p>
                  </div>
                  <button className="btn-primary px-5 py-2.5" onClick={startWizard}>
                    <FileUp className="h-4 w-4" /> New Import
                  </button>
                </motion.div>

                <Section
                  title="Recent imports"
                  action={
                    <button className="btn-ghost px-3 py-1.5" onClick={() => void loadImports()}>
                      <RefreshCw className="h-3.5 w-3.5" /> Refresh
                    </button>
                  }
                >
                  <HistoryTable imports={imports.slice(0, 5)} onOpen={openImport} />
                </Section>
              </div>
            )}

            {/* ---------------------------- connections --------------------------- */}
            {tab === "connections" && (
              <div className="space-y-8">
                <Section
                  title="Connections"
                  subtitle="Local SQLite storage. No database server credentials are required."
                >
                  {connections.length === 0 ? (
                    <p className="card p-6 text-sm text-slate-500">No connections saved yet.</p>
                  ) : (
                    <ul className="grid gap-3 md:grid-cols-2">
                      {connections.map((c) => (
                        <li key={c.id} className="card flex items-center justify-between gap-3 p-5">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-100">{c.name}</p>
                            <p className="font-mono text-xs text-slate-500">
                              {c.username}@{c.host}:{c.port} · {c.engine}
                            </p>
                          </div>
                          <button className="btn-danger px-3 py-1.5" onClick={() => removeConnection(c.id)}>
                            <Trash2 className="h-3.5 w-3.5" /> Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>

                <div className="max-w-2xl">
                  <MySQLConnection />
                </div>
              </div>
            )}

            {/* ------------------------------ imports ---------------------------- */}
            {tab === "imports" && (
              <Section
                title="Import history"
                subtitle="Click an import to see per-file results and row errors."
                action={
                  <button className="btn-ghost px-3 py-1.5" onClick={() => void loadImports()}>
                    <RefreshCw className="h-3.5 w-3.5" /> Refresh
                  </button>
                }
              >
                <HistoryTable imports={imports} onOpen={openImport} />
                {openJob && (
                  <div className="card p-5">
                    <div className="mb-4 flex items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-white">
                        Import #{openJob.id} details
                      </h3>
                      <button className="btn-ghost px-3 py-1.5" onClick={() => setOpenJob(null)}>
                        Close
                      </button>
                    </div>
                    <ImportProgress job={openJob} />
                  </div>
                )}
              </Section>
            )}

            {/* ----------------------------- settings ---------------------------- */}
            {tab === "settings" && (
              <Section title="Settings" subtitle="Your account details.">
                <div className="card max-w-lg space-y-4 p-6">
                  <div>
                    <p className="label">Name</p>
                    <p className="text-sm text-slate-200">{user?.name}</p>
                  </div>
                  <div>
                    <p className="label">Email</p>
                    <p className="text-sm text-slate-200">{user?.email}</p>
                  </div>
                  <div className="border-t border-ink-800 pt-4 text-xs text-slate-500">
                    File2DB imports CSV and Excel files into SQLite. Uploaded files are stored in a
                    temporary folder and deleted after each import.
                  </div>
                </div>
              </Section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function HistoryTable({
  imports,
  onOpen,
}: {
  imports: JobStatus[];
  onOpen: (id: number) => void;
}) {
  if (!imports.length) {
    return <p className="card p-6 text-sm text-slate-500">No imports yet.</p>;
  }
  return (
    <div className="card scroll-thin overflow-x-auto">
      <table className="min-w-full text-left text-sm">
        <thead className="border-b border-ink-800 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-3 font-medium">Date</th>
            <th className="px-4 py-3 font-medium">Database</th>
            <th className="px-4 py-3 font-medium">Files</th>
            <th className="px-4 py-3 font-medium">Rows</th>
            <th className="px-4 py-3 font-medium">Status</th>
            <th className="px-4 py-3 font-medium">Duration</th>
          </tr>
        </thead>
        <tbody>
          {imports.map((j) => (
            <tr
              key={j.id}
              onClick={() => onOpen(j.id)}
              className="cursor-pointer border-b border-ink-800/70 transition last:border-0 hover:bg-ink-850/60"
            >
              <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                {j.created_at ? new Date(j.created_at).toLocaleString() : "—"}
              </td>
              <td className="px-4 py-3 font-mono text-xs text-slate-300">{j.database_name}</td>
              <td className="px-4 py-3 text-slate-300">
                {j.files_succeeded} / {j.files_total}
                {j.files_failed > 0 && (
                  <span className="text-red-300"> · {j.files_failed} failed</span>
                )}
              </td>
              <td className="px-4 py-3 font-mono text-xs text-slate-300">
                {formatNumber(j.rows_imported)}
                {j.rows_failed > 0 && (
                  <span className="text-red-300"> / {formatNumber(j.rows_failed)} failed</span>
                )}
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={j.status} />
              </td>
              <td className="px-4 py-3 font-mono text-xs text-slate-400">
                {formatDuration(j.duration_seconds)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
