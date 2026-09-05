"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Nav from "../components/Nav";

interface AuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  decision: string;
  reason: string;
  linkedOrderId: string | null;
  order: {
    id: string;
    catalogItemId: string;
    amount: number;
    status: string;
  } | null;
}

export default function AuditPage() {
  const router = useRouter();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [decisionFilter, setDecisionFilter] = useState("");
  const [page, setPage] = useState(0);
  const limit = 50;

  const loadEntries = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: String(limit), offset: String(page * limit) });
      if (actorFilter) params.set("actor", actorFilter);
      if (decisionFilter) params.set("decision", decisionFilter);

      const res = await fetch(`/api/admin/audit?${params}`);
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      setEntries(data.entries || []);
      setTotal(data.total || 0);
    } catch {
      setError("Failed to load audit entries");
    } finally {
      setLoading(false);
    }
  }, [actorFilter, decisionFilter, page, router]);

  useEffect(() => {
    loadEntries();
    const interval = setInterval(loadEntries, 5_000);
    return () => clearInterval(interval);
  }, [loadEntries]);

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-7xl mx-auto">
          <h1 className="text-lg font-bold text-gray-900">PhasonPay AI</h1>
          <p className="text-xs text-gray-500">Merchant Dashboard</p>
        </div>
      </header>
      <Nav />

      <main className="max-w-7xl mx-auto px-6 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl font-bold text-gray-900">Audit Log</h2>
            <p className="text-sm text-gray-500 mt-1">{total} total entries</p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-3 mb-4">
          <select
            value={actorFilter}
            onChange={(e) => { setActorFilter(e.target.value); setPage(0); }}
            className="text-sm border border-gray-300 rounded-md px-3 py-1.5 bg-white"
          >
            <option value="">All actors</option>
            <option value="buyer_agent">buyer_agent</option>
            <option value="gate_engine">gate_engine</option>
            <option value="razorpay">razorpay</option>
            <option value="admin">admin</option>
          </select>

          <select
            value={decisionFilter}
            onChange={(e) => { setDecisionFilter(e.target.value); setPage(0); }}
            className="text-sm border border-gray-300 rounded-md px-3 py-1.5 bg-white"
          >
            <option value="">All outcomes</option>
            <option value="approved">approved</option>
            <option value="rejected">rejected</option>
            <option value="flagged">flagged</option>
            <option value="captured">captured</option>
            <option value="pending_approval">pending_approval</option>
          </select>

          {(actorFilter || decisionFilter) && (
            <button
              onClick={() => { setActorFilter(""); setDecisionFilter(""); setPage(0); }}
              className="text-sm text-gray-500 hover:text-gray-700"
            >
              Clear filters
            </button>
          )}
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Entries */}
        <div className="bg-white rounded-lg border border-gray-200">
          {loading && entries.length === 0 ? (
            <p className="px-6 py-4 text-sm text-gray-400 italic">Loading…</p>
          ) : entries.length === 0 ? (
            <p className="px-6 py-4 text-sm text-gray-400 italic">No audit entries found.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {entries.map((entry) => (
                <div key={entry.id} className="px-6 py-3 hover:bg-gray-50">
                  <div className="flex items-start gap-3 text-sm">
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-xs font-medium shrink-0 ${decisionColor(entry.decision)}`}
                    >
                      {entry.decision}
                    </span>
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-xs font-medium shrink-0 ${actorColor(entry.actor)}`}
                    >
                      {entry.actor}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-gray-800 text-sm">{entry.reason}</p>
                      <div className="flex items-center gap-4 mt-0.5">
                        <span className="text-xs text-gray-400">
                          {new Date(entry.timestamp).toLocaleString()}
                        </span>
                        {entry.order && (
                          <span className="text-xs text-gray-400">
                            Order {entry.order.amount}p · {entry.order.status}
                          </span>
                        )}
                        {entry.linkedOrderId && (
                          <span className="text-xs text-gray-400 font-mono">
                            {entry.linkedOrderId.slice(0, 8)}…
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pagination */}
          {total > limit && (
            <div className="px-6 py-3 border-t border-gray-200 flex items-center justify-between">
              <button
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className="text-sm text-blue-600 hover:text-blue-800 disabled:text-gray-300"
              >
                ← Previous
              </button>
              <span className="text-sm text-gray-500">
                Page {page + 1} of {Math.ceil(total / limit)}
              </span>
              <button
                onClick={() => setPage((p) => (p + 1) * limit < total ? p + 1 : p)}
                disabled={(page + 1) * limit >= total}
                className="text-sm text-blue-600 hover:text-blue-800 disabled:text-gray-300"
              >
                Next →
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function decisionColor(decision: string): string {
  switch (decision) {
    case "rejected": return "bg-red-100 text-red-700";
    case "approved": return "bg-green-100 text-green-700";
    case "captured": return "bg-green-100 text-green-700";
    case "flagged": return "bg-yellow-100 text-yellow-700";
    case "pending_approval": return "bg-orange-100 text-orange-700";
    case "kill_switch_tripped": return "bg-red-100 text-red-700";
    default: return "bg-gray-100 text-gray-700";
  }
}

function actorColor(actor: string): string {
  switch (actor) {
    case "buyer_agent": return "bg-blue-100 text-blue-700";
    case "gate_engine": return "bg-purple-100 text-purple-700";
    case "razorpay": return "bg-teal-100 text-teal-700";
    case "admin": return "bg-orange-100 text-orange-700";
    default: return "bg-gray-100 text-gray-700";
  }
}
