import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { requireAdmin } from "../../../../lib/auth";

const prisma = new PrismaClient();

/**
 * GET /api/admin/orders
 * Admin-protected. Returns all orders, newest first.
 * Query params: status (optional), limit (default 100), offset (default 0)
 */
export async function GET(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status") as
    | "PENDING"
    | "PENDING_APPROVAL"
    | "COMPLETED"
    | "REJECTED"
    | null;
  const limit = Math.min(parseInt(searchParams.get("limit") ?? "100", 10), 500);
  const offset = parseInt(searchParams.get("offset") ?? "0", 10);

  try {
    const where: Record<string, unknown> = {};
    if (status) where.status = status;

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
        include: {
          catalogItem: { select: { id: true, name: true } },
          auditLogEntries: {
            orderBy: { timestamp: "desc" },
            take: 5,
            select: {
              id: true,
              timestamp: true,
              actor: true,
              decision: true,
              reason: true,
            },
          },
        },
      }),
      prisma.order.count({ where }),
    ]);

    return NextResponse.json({ orders, total, limit, offset });
  } catch (error) {
    console.error("Failed to fetch orders:", error);
    return NextResponse.json(
      { error: "Failed to fetch orders" },
      { status: 500 }
    );
  }
}
