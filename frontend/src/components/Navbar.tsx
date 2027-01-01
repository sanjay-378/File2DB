import { Database, LogOut } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";

export type DashboardTab = "dashboard" | "connections" | "imports" | "settings";

const TABS: { key: DashboardTab; label: string }[] = [
  { key: "dashboard", label: "Dashboard" },
  { key: "connections", label: "Connections" },
  { key: "imports", label: "Imports" },
  { key: "settings", label: "Settings" },
];

export function Brand({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="flex items-center gap-2">
      <span className="grid h-8 w-8 place-items-center rounded-lg border border-brand-500/30 bg-brand-500/10">
        <Database className="h-4 w-4 text-brand-400" />
      </span>
      <span className="text-[15px] font-semibold tracking-tight text-white">File2DB</span>
    </Link>
  );
}

export default function Navbar({
  tab,
  onTab,
}: {
  tab: DashboardTab;
  onTab: (t: DashboardTab) => void;
}) {
  const { user, signOut } = useAuth();

  return (
    <header className="sticky top-0 z-40 border-b border-ink-800 bg-ink-950/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-6 px-4 sm:px-6">
        <Brand to="/dashboard" />

        <nav className="flex flex-1 items-center gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => onTab(t.key)}
              className={`rounded-md px-3 py-1.5 text-sm transition ${
                tab === t.key
                  ? "bg-ink-800 text-white"
                  : "text-slate-400 hover:bg-ink-850 hover:text-slate-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-slate-400 sm:block">{user?.name}</span>
          <button onClick={signOut} className="btn-ghost px-3 py-1.5" title="Logout">
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
}
