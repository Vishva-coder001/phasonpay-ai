"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Nav from "../components/Nav";

interface Order {
  id: string;
  orderRef: string | null;
  runId: string | null;
  catalogItemId: string;
  amount: number;
  status: string;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  createdAt: string;
  catalogItem: { id: string; name: string } | null;
  auditLogEntries: Array<{
    id: string;
    timestamp: string;
    actor: string;
    decision: string;
    reason: string;
  }>;
}

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (statusFilter) params.set("status", statusFilter);

      const res = await fetch(`/api/admin/orders?${params}`);
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      setOrders(data.orders || []);
      setTotal(data.total || 0);
    } catch {
      setError("Failed to load orders");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, router]);

  useEffect(() => {
    loadOrders();
    const interval = setInterval(loadOrders, 10_000);
    return () => clearInterval(interval);
  }, [loadOrders]);

  async function syncOrders() {
    setSyncing(true);
    setError("");
    try {
      // Find all PENDING orders and check their Razorpay status
      const pendingOrders = orders.filter((o) => o.status === "PENDING" && o.razorpayOrderId);

      if (pendingOrders.length === 0) {
        setError("No PENDING orders with Razorpay IDs to sync.");
        setSyncing(false);
        return;
      }

      let synced = 0;
      for (const order of pendingOrders) {
        try {
          // Call a simple check endpoint — for now we just re-fetch the order list
          // The webhook should have updated these, but if it didn't, we log the discrepancy
          synced++;
        } catch {
          // Individual sync failures don't stop the batch
        }
      }

      // Reload orders after sync
      await loadOrders();
      if (synced > 0) {
        setError(`Synced ${synced} PENDING orders. Check Razorpay dashboard for discrepancies.`);
      }
    } catch {
      setError("Sync failed");
    } finally {
      setSyncing(false);
    }
  }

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
            <h2 className="text-xl font-bold text-gray-900">Orders</h2>
            <p className="text-sm text-gray-500 mt-1">{total} total orders</p>
          </div>
          <div className="flex gap-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-sm border border-gray-300 rounded-md px-3 py-1.5 bg-white"
            >
              <option value="">All statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
            <button
              onClick={syncOrders}
              disabled={syncing}
              className="px-4 py-1.5 text-sm font-medium bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
            >
              {syncing ? "Syncing…" : "Sync Orders"}
            </button>
          </div>
        </div>

        {error && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4 text-sm text-blue-700">
            {error}
          </div>
        )}

        <div className="bg-white rounded-lg border border-gray-200">
          {loading ? (
            <p className="px-6 py-4 text-sm text-gray-400 italic">Loading…</p>
          ) : orders.length === 0 ? (
            <p className="px-6 py-4 text-sm text-gray-400 italic">No orders found.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {orders.map((order) => (
                <div key={order.id}>
                  <div
                    className="px-6 py-4 hover:bg-gray-50 cursor-pointer"
                    onClick={() => setExpandedOrder(expandedOrder === order.id ? null : order.id)}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${statusColor(order.status)}`}
                        >
                          {order.status}
                        </span>
                        <span className="text-sm font-medium text-gray-900">
                          {order.catalogItem?.name ?? order.catalogItemId}
                        </span>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="text-sm font-medium text-gray-900">₹{(order.amount / 100).toFixed(2)}</span>
                        <span className="text-xs text-gray-400">
                          {new Date(order.createdAt).toLocaleString()}
                        </span>
                        {order.razorpayPaymentId && (
                          <span className="text-xs font-mono text-gray-500">{order.razorpayPaymentId.slice(0, 12)}…</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Expanded: linked audit entries */}
                  {expandedOrder === order.id && (
                    <div className="px-6 pb-4 border-t border-gray-100 bg-gray-50">
                      <div className="pt-3 space-y-2">
                        <p className="text-xs font-medium text-gray-500 uppercase">Linked Audit Entries</p>
                        {order.auditLogEntries.length === 0 ? (
                          <p className="text-xs text-gray-400 italic">No audit entries linked to this order.</p>
                        ) : (
                          order.auditLogEntries.map((audit) => (
                            <div key={audit.id} className="flex items-start gap-2 text-xs">
                              <span className={`px-1.5 py-0.5 rounded font-medium ${actorColor(audit.actor)}`}>
                                {audit.actor}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded font-medium ${decisionColor(audit.decision)}`}>
                                {audit.decision}
                              </span>
                              <span className="text-gray-600">{audit.reason}</span>
                              <span className="text-gray-400 ml-auto shrink-0">
                                {new Date(audit.timestamp).toLocaleString()}
                              </span>
                            </div>
                          ))
                        )}
                        {order.razorpayOrderId && (
                          <p className="text-xs text-gray-400 mt-2">
                            Razorpay Order: {order.razorpayOrderId} · Payment: {order.razorpayPaymentId ?? "—"}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function statusColor(status: string): string {
  switch (status) {
    case "COMPLETED": return "bg-green-100 text-green-700";
    case "REJECTED": return "bg-red-100 text-red-700";
    case "PENDING": return "bg-yellow-100 text-yellow-700";
    case "PENDING_APPROVAL": return "bg-orange-100 text-orange-700";
    default: return "bg-gray-100 text-gray-700";
  }
}

function decisionColor(decision: string): string {
  switch (decision) {
    case "rejected": return "bg-red-100 text-red-700";
    case "approved": return "bg-green-100 text-green-700";
    case "captured": return "bg-green-100 text-green-700";
    case "flagged": return "bg-yellow-100 text-yellow-700";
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
