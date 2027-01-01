import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { formatDuration, formatNumber, type JobStatus } from "../api";

function Stat({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-900/60 px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p
        className={`mt-1 font-mono text-lg ${
          tone === "good" ? "text-brand-400" : tone === "bad" ? "text-red-300" : "text-white"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default function ImportProgress({ job }: { job: JobStatus }) {
  const running = job.status === "running";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin text-brand-400" />
          ) : job.files_failed === 0 ? (
            <CheckCircle2 className="h-4 w-4 text-brand-400" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          )}
          <h3 className="text-sm font-semibold text-white">
            {running ? "Importing…" : "Import complete"}
          </h3>
        </div>
        <span className="text-xs text-slate-500">
          Target database <span className="font-mono text-slate-300">{job.database_name}</span>
        </span>
      </div>

      {running && job.current_file && (
        <p className="text-xs text-slate-400">
          Currently processing <span className="font-mono text-slate-200">{job.current_file}</span>
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Files" value={`${job.files_done} / ${job.files_total}`} />
        <Stat label="Rows processed" value={formatNumber(job.rows_processed)} />
        <Stat label="Successful" value={formatNumber(job.rows_imported)} tone="good" />
        <Stat
          label="Failed"
          value={formatNumber(job.rows_failed)}
          tone={job.rows_failed ? "bad" : undefined}
        />
        <Stat label="Elapsed" value={formatDuration(job.duration_seconds)} />
      </div>

      <ul className="space-y-3">
        {job.files.map((f) => (
          <li
            key={`${f.file_id}-${f.sheet ?? ""}`}
            className="rounded-lg border border-ink-700 bg-ink-900/60 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-100">
                  {f.filename}
                  {f.sheet && <span className="text-slate-500"> · {f.sheet}</span>}
                </p>
                <p className="text-xs text-slate-500">
                  → <span className="font-mono">{f.table}</span> · {f.mode}
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                {f.status === "completed" && (
                  <span className="badge bg-brand-500/10 text-brand-400">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Imported
                  </span>
                )}
                {f.status === "failed" && (
                  <span className="badge bg-red-500/10 text-red-300">
                    <XCircle className="h-3.5 w-3.5" /> Failed
                  </span>
                )}
                {f.status === "running" && (
                  <span className="badge bg-ink-800 text-slate-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Importing
                  </span>
                )}
                {f.status === "pending" && (
                  <span className="badge bg-ink-800 text-slate-500">Queued</span>
                )}
                <span className="font-mono text-slate-400">{f.percent}%</span>
              </div>
            </div>

            <div className="mt-3 h-2 overflow-hidden rounded-full bg-ink-800">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  f.status === "failed" ? "bg-red-500/70" : "bg-brand-500"
                }`}
                style={{ width: `${f.status === "failed" ? 100 : f.percent}%` }}
              />
            </div>

            <p className="mt-2 text-xs text-slate-500">
              {formatNumber(f.rows_imported)} imported
              {f.rows_failed > 0 && (
                <span className="text-red-300"> · {formatNumber(f.rows_failed)} failed</span>
              )}
              {f.total_rows > 0 && ` · ${formatNumber(f.total_rows)} total`}
            </p>

            {f.error && (
              <div className="mt-3 rounded-lg border border-red-500/25 bg-red-500/[0.07] p-3">
                <p className="text-xs font-semibold text-red-300">Import failed</p>
                <p className="mt-1 text-xs text-red-200/90">Reason: {f.error}</p>
              </div>
            )}

            {f.row_errors.length > 0 && (
              <details className="mt-3 rounded-lg border border-red-500/20 bg-red-500/[0.05] p-3">
                <summary className="cursor-pointer text-xs font-semibold text-red-300">
                  {formatNumber(f.rows_failed)} row error{f.rows_failed === 1 ? "" : "s"} — view
                  details
                </summary>
                <div className="scroll-thin mt-3 max-h-56 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="px-2 py-1 font-medium">Row</th>
                        <th className="px-2 py-1 font-medium">Column</th>
                        <th className="px-2 py-1 font-medium">Value</th>
                        <th className="px-2 py-1 font-medium">Error</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono text-slate-300">
                      {f.row_errors.map((e, i) => (
                        <tr key={i} className="border-t border-ink-800">
                          <td className="px-2 py-1">{formatNumber(e.row)}</td>
                          <td className="px-2 py-1">{e.column}</td>
                          <td className="px-2 py-1 text-amber-300">{e.value || "(empty)"}</td>
                          <td className="px-2 py-1 text-red-300">{e.error}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 font-sans text-[11px] text-slate-500">
                    Showing up to the first 200 row errors.
                  </p>
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
