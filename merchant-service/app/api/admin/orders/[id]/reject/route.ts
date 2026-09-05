import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { requireAdmin } from "../../../../../../lib/auth";
import { writeAuditEntry } from "../../../../../../services/auditLogService";

const prisma = new PrismaClient();

/**
 * POST /api/admin/orders/:id/reject
 * Admin-protected. Rejects a PENDING_APPROVAL order.
 * No Razorpay call is made. Writes an actor: "admin" audit entry.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  const { id } = await params;

  try {
    const order = await prisma.order.findUnique({ where: { id } });

    if (!order) {
      return NextResponse.json(
        { error: `Order not found: ${id}` },
        { status: 404 }
      );
    }

    if (order.status !== "PENDING_APPROVAL") {
      return NextResponse.json(
        {
          error: `Order ${id} is not PENDING_APPROVAL (current status: ${order.status})`,
        },
        { status: 400 }
      );
    }

    // 1. Update order status to REJECTED
    await prisma.order.update({
      where: { id },
      data: { status: "REJECTED" },
    });

    // 2. Read optional reason from request body
    let reason = "Admin manually rejected the order";
    try {
      const body = await request.json();
      if (body?.reason && typeof body.reason === "string") {
        reason = body.reason;
      }
    } catch {
      // No body or invalid body — use default reason
    }

    // 3. Write admin audit entry
    await writeAuditEntry({
      actor: "admin",
      decision: "rejected",
      reason: `Admin rejected PENDING_APPROVAL order ${id}. ${reason}`,
      linkedOrderId: id,
    });

    return NextResponse.json({
      success: true,
      order: {
        id,
        status: "REJECTED",
      },
    });
  } catch (error) {
    console.error(`Failed to reject order ${id}:`, error);

    await writeAuditEntry({
      actor: "admin",
      decision: "reject_failed",
      reason: `Admin rejection of order ${id} failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      linkedOrderId: id,
    }).catch(() => {});

    return NextResponse.json(
      { error: `Failed to reject order: ${error instanceof Error ? error.message : "Unknown error"}` },
      { status: 500 }
    );
  }
}
