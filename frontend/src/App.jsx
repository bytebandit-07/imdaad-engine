import { useEffect, useState } from "react";

const AREAS = ["shelter", "food", "transport", "medical", "budget", "shifts"];

export default function App() {
  const [data, setData] = useState({ plan: null, trace: null });
  const [activeTab, setActiveTab] = useState("shelter");
  const [error, setError] = useState(null);

  const fetchDashboard = async () => {
    try {
      const res = await fetch("/api/dashboard");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json);
      setError(null);
    } catch (err) {
      setError("Backend not running yet (start uvicorn backend.server:app --port 8000)");
    }
  };

  useEffect(() => {
    fetchDashboard();
    const id = setInterval(fetchDashboard, 3000);
    return () => clearInterval(id);
  }, []);

  const { plan, trace } = data;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <header className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-emerald-400">
            Imdaad Engine
          </h1>
          <p className="text-sm text-slate-400">
            5-Day Flood Relief Camp &amp; Supply Distribution Planner
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="px-3 py-1 rounded-full bg-slate-900 border border-slate-700">
            Status: <strong className="text-emerald-400">{plan?.status || "AWAITING RUN"}</strong>
          </span>
          <span className="px-3 py-1 rounded-full bg-slate-900 border border-slate-700">
            Total Tokens:{" "}
            <strong className="text-sky-400">
              {trace?.totals?.grand_total?.total_tokens ?? 0}
            </strong>
          </span>
          <button
            onClick={fetchDashboard}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </header>

      {error && (
        <div className="max-w-7xl mx-auto mb-6 p-4 rounded-xl bg-amber-950/50 border border-amber-700/60 text-amber-200 text-sm">
          {error}
        </div>
      )}

      <main className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 cols: 6-Area Plan */}
        <section className="lg:col-span-2 bg-slate-900/70 border border-slate-800 rounded-2xl p-5">
          <div className="flex flex-wrap gap-2 mb-5">
            {AREAS.map((area) => (
              <button
                key={area}
                onClick={() => setActiveTab(area)}
                className={`px-3.5 py-1.5 rounded-lg text-sm font-medium capitalize cursor-pointer transition ${
                  activeTab === area
                    ? "bg-emerald-600 text-white"
                    : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {area}
              </button>
            ))}
          </div>

          {plan?.areas?.[activeTab] ? (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold capitalize text-white">
                {activeTab} Plan
              </h2>
              <p className="text-slate-300 text-sm">{plan.areas[activeTab].headline}</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {(plan.areas[activeTab].key_metrics || []).map((m, idx) => (
                  <div key={idx} className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-xs text-slate-400">{m.label}</div>
                    <div className="text-lg font-bold text-emerald-400">{m.value}</div>
                    <div className="text-xs text-slate-500">{m.unit}</div>
                  </div>
                ))}
              </div>
              <pre className="text-xs bg-slate-950 p-4 rounded-xl border border-slate-800 overflow-x-auto text-slate-300">
                {JSON.stringify(plan.areas[activeTab], null, 2)}
              </pre>
            </div>
          ) : (
            <div className="py-12 text-center text-slate-500">
              No plan generated yet. Run <code className="text-slate-300">python run.py data/sample_pack.txt</code>.
            </div>
          )}
        </section>

        {/* Right col: Flagged Messages + Trace Summary */}
        <aside className="space-y-6">
          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-5">
            <h3 className="font-semibold text-rose-400 mb-3">
              Rejected / Stale Messages ({plan?.flagged_messages?.length ?? 0})
            </h3>
            <div className="space-y-2 text-xs">
              {(plan?.flagged_messages || []).map((msg, i) => (
                <div key={i} className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="flex justify-between font-semibold mb-1">
                    <span>{msg.message_id} · {msg.sender}</span>
                    <span className="text-rose-400">{msg.status}</span>
                  </div>
                  <p className="text-slate-400 mb-1">"{msg.raw_text}"</p>
                  <p className="text-amber-300">Reason: {msg.specific_reason}</p>
                </div>
              ))}
              {!plan?.flagged_messages?.length && (
                <p className="text-slate-500">No flagged messages yet.</p>
              )}
            </div>
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-5">
            <h3 className="font-semibold text-sky-400 mb-3">
              Model Trace ({trace?.calls?.length ?? 0} calls)
            </h3>
            <div className="space-y-2 text-xs max-h-96 overflow-y-auto">
              {(trace?.calls || []).map((c) => (
                <div key={c.call_number} className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="flex justify-between font-semibold text-sky-300">
                    <span>#{c.call_number} [{c.area}]</span>
                    <span>{c.total_tokens} tok</span>
                  </div>
                  <div className="text-slate-400">{c.model}</div>
                </div>
              ))}
              {!trace?.calls?.length && (
                <p className="text-slate-500">No trace calls recorded yet.</p>
              )}
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}
