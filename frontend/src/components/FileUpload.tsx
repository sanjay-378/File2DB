import { useRef, useState } from "react";
import { FileSpreadsheet, FileText, Loader2, Trash2, UploadCloud } from "lucide-react";
import { formatBytes, formatNumber, type AnalyzedFile } from "../api";

const ALLOWED = [".csv", ".xlsx", ".xls"];

function extOf(name: string) {
  const i = name.lastIndexOf(".");
  return i === -1 ? "" : name.slice(i).toLowerCase();
}

export default function FileUpload({
  files,
  analyzing,
  onAdd,
  onRemove,
}: {
  files: AnalyzedFile[];
  analyzing: boolean;
  onAdd: (files: File[]) => void;
  onRemove: (index: number) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState<string[]>([]);

  function handle(list: FileList | null) {
    if (!list) return;
    const all = Array.from(list);
    const ok = all.filter((f) => ALLOWED.includes(extOf(f.name)));
    const bad = all.filter((f) => !ALLOWED.includes(extOf(f.name))).map((f) => f.name);
    setRejected(bad);
    if (ok.length) onAdd(ok);
  }

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handle(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition ${
          dragging
            ? "border-brand-500/70 bg-brand-500/[0.06]"
            : "border-ink-700 bg-ink-900/40 hover:border-ink-600"
        }`}
      >
        <span className="grid h-12 w-12 place-items-center rounded-xl border border-ink-700 bg-ink-850">
          {analyzing ? (
            <Loader2 className="h-5 w-5 animate-spin text-brand-400" />
          ) : (
            <UploadCloud className="h-5 w-5 text-brand-400" />
          )}
        </span>
        <p className="mt-4 text-sm font-medium text-slate-200">
          {analyzing ? "Analyzing files…" : "Drop CSV or Excel files here"}
        </p>
        <p className="mt-1 text-xs text-slate-500">or</p>
        <span className="mt-2 text-sm font-medium text-brand-400">Browse Files</span>
        <p className="mt-3 text-xs text-slate-500">.csv · .xlsx · .xls — one or many files</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".csv,.xlsx,.xls"
          className="hidden"
          onChange={(e) => {
            handle(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {rejected.length > 0 && (
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-sm text-amber-300">
          Skipped unsupported file{rejected.length > 1 ? "s" : ""}: {rejected.join(", ")}
        </p>
      )}

      {files.length > 0 && (
        <ul className="divide-y divide-ink-800 overflow-hidden rounded-xl border border-ink-700">
          {files.map((f, i) => {
            const rows = (f.sheets ?? []).reduce((sum, s) => sum + s.row_count, 0);
            const isExcel = f.ext !== ".csv";
            return (
              <li
                key={`${f.filename}-${i}`}
                className="flex items-center gap-3 bg-ink-900/60 px-4 py-3"
              >
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-ink-700 bg-ink-850">
                  {isExcel ? (
                    <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <FileText className="h-4 w-4 text-sky-400" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-100">{f.filename}</p>
                  {f.error ? (
                    <p className="text-xs text-red-300">{f.error}</p>
                  ) : (
                    <p className="text-xs text-slate-500">
                      {formatNumber(rows)} rows
                      {f.size != null && ` · ${formatBytes(f.size)}`}
                      {f.sheets && f.sheets.length > 1 && ` · ${f.sheets.length} sheets`}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => onRemove(i)}
                  className="rounded-md p-2 text-slate-500 transition hover:bg-ink-800 hover:text-red-300"
                  title="Remove file"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
