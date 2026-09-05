import { PrismaClient } from "@prisma/client";
import type { CatalogItem } from "../../shared/types";

const prisma = new PrismaClient();

/**
 * Returns the full merchant catalog in the CatalogItem[] shape
 * defined in shared/types.ts. No auth, no side effects.
 */
export async function getCatalog(): Promise<CatalogItem[]> {
  const rows = await prisma.catalogItem.findMany({
    orderBy: { name: "asc" },
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    priceInPaise: row.priceInPaise,
    currency: row.currency,
    category: row.category,
    attributes: row.attributes as Record<string, unknown>,
    stock: row.stock,
  }));
}
