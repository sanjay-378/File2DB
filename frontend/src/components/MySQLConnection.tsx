import { useState } from "react";
import { CheckCircle2, Database, Loader2 } from "lucide-react";
import { errorMessage, sqliteApi, type Creds } from "../api";

export default function SQLiteConnection({ onTested }: { onTested?: (creds: Creds) => void }) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  async function test() {
    setTesting(true);
    setResult(null);
    try {
      await sqliteApi.test({});
      setResult({ ok: true, message: "SQLite database ready" });
      onTested?.({});
    } catch (err) {
      setResult({ ok: false, message: errorMessage(err, "Could not open SQLite.") });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-center gap-2">
        <Database className="h-4 w-4 text-brand-400" />
        <h3 className="text-sm font-semibold text-white">Local SQLite database</h3>
      </div>
      <p className="text-sm text-slate-400">
        No server, host, port, username, or password is required. Import databases are stored as local SQLite files.
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button className="btn-primary" onClick={test} disabled={testing}>
          {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
          Connect to SQLite
        </button>
        {result && (
          <span className={result.ok ? "badge bg-brand-500/10 text-brand-400" : "badge bg-red-500/10 text-red-300"}>
            {result.message}
          </span>
        )}
      </div>
    </div>
  );
}
