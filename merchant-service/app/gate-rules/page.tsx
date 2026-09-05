"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Nav from "../components/Nav";

interface GateRule {
  id: string;
  type: string;
  threshold: number | string[];
  actionOnFail: string;
}

interface MerchantSettings {
  id: string;
  paymentMode: string;
  maxSpendPerTxn: number;
  maxSpendPerRun: number;
  maxTxnPerRun: number;
  killSwitchActive: boolean;
  consecutiveRejectionLimit: number;
}

interface PendingOrder {
  id: string;
  catalogItemId: string;
  amount: number;
  status: string;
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

export default function GateRulesPage() {
  const router = useRouter();
  const [rules, setRules] = useState<GateRule[]>([]);
  const [settings, setSettings] = useState<MerchantSettings | null>(null);
  const [pendingOrders, setPendingOrders] = useState<PendingOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [rulesRes, ordersRes] = await Promise.all([
        fetch("/api/admin/gate-rules"),
        fetch("/api/admin/orders?status=PENDING_APPROVAL"),
      ]);

      if (rulesRes.status === 401 || ordersRes.status === 401) {
        router.push("/login");
        return;
      }

      const rulesData = await rulesRes.json();
      const ordersData = await ordersRes.json();

      setRules(rulesData.rules || []);
      setSettings(rulesData.settings || null);
      setPendingOrders(ordersData.orders || []);
    } catch {
      setError("Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 10_000);
    return () => clearInterval(interval);
  }, [loadData]);

  async function updateSettings(updates: Partial<MerchantSettings>) {
    setActionLoading("settings");
    setError("");
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to update settings");
        return;
      }
      const updated = await res.json();
      setSettings((s) => (s ? { ...s, ...updated } : s));
    } catch {
      setError("Failed to update settings");
    } finally {
      setActionLoading(null);
    }
  }

  async function approveOrder(orderId: string) {
    setActionLoading(orderId);
    setError("");
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/approve`, {
        method: "POST",
      });
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to approve order");
        return;
      }
      await loadData();
    } catch {
      setError("Failed to approve order");
    } finally {
      setActionLoading(null);
    }
  }

  async function rejectOrder(orderId: string) {
    setActionLoading(orderId);
    setError("");
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Admin manually rejected" }),
      });
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to reject order");
        return;
      }
      await loadData();
    } catch {
      setError("Failed to reject order");
    } finally {
      setActionLoading(null);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <Nav />
        <div className="max-w-7xl mx-auto px-6 py-8">
          <p className="text-gray-400">Loading…</p>
        </div>
      </div>
    );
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
        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Settings Controls */}
        {settings && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
            {/* Payment Mode Toggle */}
            <div className="bg-white rounded-lg border border-gray-200 p-6">
              <h3 className="text-sm font-semibold text-gray-700 mb-4">Payment Mode</h3>
              <div className="flex gap-2">
                <button
                  onClick={() => updateSettings({ paymentMode: "autonomous" })}
                  disabled={actionLoading === "settings"}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                    settings.paymentMode === "autonomous"
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  } ${actionLoading === "settings" ? "opacity-50" : ""}`}
                >
                  Autonomous
                </button>
                <button
                  onClick={() => updateSettings({ paymentMode: "manual_approval" })}
                  disabled={actionLoading === "settings"}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                    settings.paymentMode === "manual_approval"
                      ? "bg-orange-600 text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  } ${actionLoading === "settings" ? "opacity-50" : ""}`}
                >
                  Manual Approval
                </button>
              </div>
              <p className="text-xs text-gray-400 mt-2">
                {settings.paymentMode === "autonomous"
                  ? "Gate decisions are auto-enforced. No human review."
                  : "Purchases require explicit admin approval before Razorpay is called."}
              </p>
            </div>

            {/* Kill Switch */}
            <div className="bg-white rounded-lg border border-gray-200 p-6">
              <h3 className="text-sm font-semibold text-gray-700 mb-4">Kill Switch</h3>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => updateSettings({ killSwitchActive: !settings.killSwitchActive })}
                  disabled={actionLoading === "settings"}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    settings.killSwitchActive ? "bg-red-600" : "bg-gray-200"
                  } ${actionLoading === "settings" ? "opacity-50" : ""}`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                      settings.killSwitchActive ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
                <div>
                  <span className="text-sm font-medium text-gray-900">
                    {settings.killSwitchActive ? "ACTIVE — All payments paused" : "Inactive"}
                  </span>
                  <p className="text-xs text-gray-400 mt-0.5">
                    When active, the gate engine rejects every purchase request.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Gate Rules Table */}
        <div className="bg-white rounded-lg border border-gray-200 mb-8">
          <div className="px-6 py-4 border-b border-gray-200">
            <h3 className="text-sm font-semibold text-gray-700">Active Gate Rules</h3>
          </div>
          {rules.length === 0 ? (
            <p className="px-6 py-4 text-sm text-gray-400 italic">No gate rules configured.</p>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50">
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Rule Type</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Threshold</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Action on Fail</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id} className="border-b border-gray-100 last:border-0">
                    <td className="px-6 py-3">
                      <span className="text-sm font-medium text-gray-900">{rule.type}</span>
                    </td>
                    <td className="px-6 py-3">
                      <span className="text-sm text-gray-700 font-mono">
                        {typeof rule.threshold === "number"
                          ? `${rule.threshold}p (₹${(rule.threshold / 100).toFixed(2)})`
                          : JSON.stringify(rule.threshold)}
                      </span>
                    </td>
                    <td className="px-6 py-3">
                      <span className={`text-xs px-2 py-0.5 rounded ${
                        rule.actionOnFail === "reject"
                          ? "bg-red-100 text-red-700"
                          : "bg-yellow-100 text-yellow-700"
                      }`}>
                        {rule.actionOnFail}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pending Approval Queue */}
        <div className="bg-white rounded-lg border border-gray-200">
          <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-700">
              Pending Approval Queue
              {pendingOrders.length > 0 && (
                <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-orange-100 text-orange-700">
                  {pendingOrders.length}
                </span>
              )}
            </h3>
          </div>
          {pendingOrders.length === 0 ? (
            <p className="px-6 py-4 text-sm text-gray-400 italic">
              No orders pending approval.
              {settings?.paymentMode === "autonomous"
                ? " (Switch to manual_approval mode to see orders here.)"
                : ""}
            </p>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50">
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Order ID</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Item</th>
                  <th className="text-right px-6 py-3 text-xs font-medium text-gray-500 uppercase">Amount</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Created</th>
                  <th className="text-right px-6 py-3 text-xs font-medium text-gray-500 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingOrders.map((order) => (
                  <tr key={order.id} className="border-b border-gray-100 last:border-0">
                    <td className="px-6 py-3">
                      <span className="text-xs font-mono text-gray-600">{order.id.slice(0, 8)}…</span>
                    </td>
                    <td className="px-6 py-3">
                      <span className="text-sm text-gray-900">
                        {order.catalogItem?.name ?? order.catalogItemId}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-right">
                      <span className="text-sm font-medium text-gray-900">₹{(order.amount / 100).toFixed(2)}</span>
                    </td>
                    <td className="px-6 py-3">
                      <span className="text-xs text-gray-500">
                        {new Date(order.createdAt).toLocaleString()}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => approveOrder(order.id)}
                          disabled={actionLoading === order.id}
                          className="px-3 py-1 text-xs font-medium bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50"
                        >
                          {actionLoading === order.id ? "…" : "Approve"}
                        </button>
                        <button
                          onClick={() => rejectOrder(order.id)}
                          disabled={actionLoading === order.id}
                          className="px-3 py-1 text-xs font-medium bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50"
                        >
                          {actionLoading === order.id ? "…" : "Reject"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </main>
    </div>
  );
}
