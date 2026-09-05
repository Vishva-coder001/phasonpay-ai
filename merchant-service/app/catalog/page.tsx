import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { validateSession } from "../../services/adminAuthService";
import Nav from "../components/Nav";

/**
 * /catalog — read-only view of the current catalog and stock levels.
 * Server component. Fetches data from Prisma directly (merchant-internal).
 */
export default async function CatalogPage() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get("session")?.value ?? null;

  if (!validateSession(sessionToken)) {
    redirect("/login");
  }

  let catalog: Array<{
    id: string;
    name: string;
    priceInPaise: number;
    currency: string;
    category: string;
    attributes: unknown;
    stock: number;
  }> = [];

  try {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();

    catalog = await prisma.catalogItem.findMany({ orderBy: { name: "asc" } });
    await prisma.$disconnect();
  } catch (error) {
    console.error("Failed to load catalog:", error);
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
            <h2 className="text-xl font-bold text-gray-900">Catalog</h2>
            <p className="text-sm text-gray-500 mt-1">
              {catalog.length} items · Stock levels from database
            </p>
          </div>
        </div>

        {catalog.length === 0 ? (
          <div className="bg-white rounded-lg border border-gray-200 p-8 text-center">
            <p className="text-gray-400">No catalog items found.</p>
          </div>
        ) : (
          <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50">
                  <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Name</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Category</th>
                  <th className="text-right px-4 py-3 text-xs font-medium text-gray-500 uppercase">Price</th>
                  <th className="text-right px-4 py-3 text-xs font-medium text-gray-500 uppercase">Stock</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Attributes</th>
                </tr>
              </thead>
              <tbody>
                {catalog.map((item) => (
                  <tr key={item.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <span className="text-sm font-medium text-gray-900">{item.name}</span>
                      <span className="block text-xs text-gray-400 font-mono">{item.id.slice(0, 8)}…</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded">{item.category}</span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="text-sm font-medium text-gray-900">₹{(item.priceInPaise / 100).toFixed(2)}</span>
                      <span className="block text-xs text-gray-400">{item.priceInPaise}p</span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className={`text-sm font-medium ${item.stock > 50 ? "text-green-700" : item.stock > 10 ? "text-yellow-700" : "text-red-700"}`}>
                        {item.stock}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-xs text-gray-500 font-mono">
                        {Object.entries(item.attributes as Record<string, unknown>)
                          .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
                          .join(", ")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
