import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { validateSession } from "../../services/adminAuthService";
import Nav from "../components/Nav";

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get("session")?.value ?? null;

  if (!validateSession(sessionToken)) {
    redirect("/login");
  }

  let totalOrders = 0;
  let totalRejections = 0;
  let catalogSize = 0;
  let recentActivity: Array<{
    id: string;
    timestamp: string | Date;
    actor: string;
    decision: string;
    reason: string;
    linkedOrderId: string | null;
    order: { id: string; catalogItemId: string; amount: number; status: string } | null;
  }> = [];

  try {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();

    const [orderCount, rejectionCount, catCount, recent] = await Promise.all([
      prisma.order.count(),
      prisma.auditLogEntry.count({ where: { decision: "rejected" } }),
      prisma.catalogItem.count(),
      prisma.auditLogEntry.findMany({
        orderBy: { timestamp: "desc" },
        take: 15,
        include: {
          order: {
            select: {
              id: true,
              catalogItemId: true,
              amount: true,
              status: true,
            },
          },
        },
      }),
    ]);

    totalOrders = orderCount;
    totalRejections = rejectionCount;
    catalogSize = catCount;
    recentActivity = recent;

    await prisma.$disconnect();
  } catch (error) {
    console.error("Failed to load dashboard data:", error);
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 px-6 py-4 shadow-sm">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-gray-900">PhasonPay AI</h1>
            <p className="text-xs text-gray-500">Merchant Dashboard</p>
          </div>
        </div>
      </header>
      <Nav />

      <main className="max-w-7xl mx-auto px-6 py-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <MetricCard label="Total Orders" value={String(totalOrders)} accent="border-blue-500" />
          <MetricCard label="Gate Rejections" value={String(totalRejections)} accent="border-red-500" />
          <MetricCard label="Catalog Items" value={String(catalogSize)} accent="border-emerald-500" />
        </div>

        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <h2 className="text-sm font-semibold text-gray-700 mb-4">
            Recent Activity
          </h2>
          {recentActivity.length === 0 ? (
            <p className="text-sm text-gray-400 italic">
              No activity yet. Activity will appear here once the buyer agent runs.
            </p>
          ) : (
            <div className="space-y-1 max-h-96 overflow-y-auto">
              {recentActivity.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start gap-3 text-sm border-b border-gray-100 py-3 last:border-0 hover:bg-gray-50 rounded-md px-2 -mx-2 transition-colors"
                >
                  <span
                    className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${decisionColor(
                      entry.decision
                    )}`}
                  >
                    {entry.decision}
                  </span>
                  <span
                    className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${actorColor(
                      entry.actor
                    )}`}
                  >
                    {entry.actor}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-gray-800 truncate">{entry.reason}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {new Date(entry.timestamp).toLocaleString()}
                      {entry.order
                        ? ` · Order ${entry.order.amount}p · ${entry.order.status}`
                        : ""}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function MetricCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent: string;
}) {
  return (
    <div
      className={`bg-white rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow border-l-4 ${accent} p-5`}
    >
      <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">
        {label}
      </p>
      <p className="mt-1 text-3xl font-bold text-gray-900">{value}</p>
    </div>
  );
}

function decisionColor(decision: string): string {
  switch (decision) {
    case "rejected":
      return "bg-red-100 text-red-700";
    case "approved":
      return "bg-green-100 text-green-700";
    case "captured":
      return "bg-green-100 text-green-700";
    case "flagged":
      return "bg-yellow-100 text-yellow-700";
    case "pending_approval":
      return "bg-orange-100 text-orange-700";
    case "kill_switch_tripped":
      return "bg-red-100 text-red-700";
    default:
      return "bg-gray-100 text-gray-700";
  }
}

function actorColor(actor: string): string {
  switch (actor) {
    case "buyer_agent":
      return "bg-blue-100 text-blue-700";
    case "gate_engine":
      return "bg-purple-100 text-purple-700";
    case "razorpay":
      return "bg-teal-100 text-teal-700";
    case "admin":
      return "bg-orange-100 text-orange-700";
    default:
      return "bg-gray-100 text-gray-700";
  }
}