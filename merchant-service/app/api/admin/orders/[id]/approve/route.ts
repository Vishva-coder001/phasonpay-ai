import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { requireAdmin } from "../../../../../../lib/auth";
import { writeAuditEntry } from "../../../../../../services/auditLogService";
import {
  createRazorpayOrder,
  captureRazorpayPayment,
  executeTokenizedPayment,
} from "../../../../../../services/razorpayService";

const prisma = new PrismaClient();

/**
 * POST /api/admin/orders/:id/approve
 * Admin-protected. Approves a PENDING_APPROVAL order.
 * Creates a Razorpay order, executes tokenized payment, captures, marks COMPLETED.
 * Writes an actor: "admin" audit entry.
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

    // 1. Create Razorpay order (authorize only)
    let razorpayResult;
    try {
      razorpayResult = await createRazorpayOrder(
        order.amount,
        "INR",
        order.orderRef || `admin_approve_${id}`
      );
    } catch (razorpayError) {
      const errorMessage =
        razorpayError instanceof Error
          ? razorpayError.message
          : "Razorpay order creation failed";

      await writeAuditEntry({
        actor: "admin",
        decision: "approve_failed",
        reason: `Admin approval of order ${id} failed at Razorpay order creation: ${errorMessage}`,
        linkedOrderId: id,
      });

      return NextResponse.json(
        { error: `Razorpay error: ${errorMessage}` },
        { status: 502 }
      );
    }

    // 2. Execute tokenized payment (Puppeteer-based)
    let tokenPayment;
    try {
      tokenPayment = await executeTokenizedPayment(
        razorpayResult.orderId,
        order.amount
      );
    } catch (paymentError) {
      const errorMessage =
        paymentError instanceof Error
          ? paymentError.message
          : "Tokenized payment failed";

      await writeAuditEntry({
        actor: "admin",
        decision: "approve_failed",
        reason: `Admin approval of order ${id} failed at tokenized payment: ${errorMessage}. Razorpay order ${razorpayResult.orderId} will auto-expire.`,
        linkedOrderId: id,
      });

      return NextResponse.json(
        { error: `Payment failed: ${errorMessage}` },
        { status: 502 }
      );
    }

    // 3. Capture payment
    let captureResult;
    try {
      captureResult = await captureRazorpayPayment(
        razorpayResult.orderId,
        order.amount
      );
    } catch (captureError) {
      const errorMessage =
        captureError instanceof Error
          ? captureError.message
          : "Capture failed";

      await writeAuditEntry({
        actor: "admin",
        decision: "approve_failed",
        reason: `Admin approval of order ${id} failed at Razorpay capture: ${errorMessage}. Payment ${tokenPayment.paymentId} was authorized but not captured.`,
        linkedOrderId: id,
      });

      return NextResponse.json(
        { error: `Capture failed: ${errorMessage}` },
        { status: 502 }
      );
    }

    // 4. Update order status
    await prisma.order.update({
      where: { id },
      data: {
        status: "COMPLETED",
        razorpayOrderId: razorpayResult.orderId,
        razorpayPaymentId: captureResult.paymentId,
      },
    });

    // 5. Write razorpay audit entry
    await writeAuditEntry({
      actor: "razorpay",
      decision: "captured",
      reason: `Payment ${captureResult.paymentId} captured for admin-approved order ${id} — ${order.amount} INR`,
      linkedOrderId: id,
    });

    // 6. Write admin audit entry (after payment succeeds)
    await writeAuditEntry({
      actor: "admin",
      decision: "approved",
      reason: `Admin approved PENDING_APPROVAL order ${id}. Payment ${captureResult.paymentId} captured.`,
      linkedOrderId: id,
    });

    return NextResponse.json({
      success: true,
      order: {
        id,
        status: "COMPLETED",
        razorpayOrderId: razorpayResult.orderId,
        razorpayPaymentId: captureResult.paymentId,
      },
    });
  } catch (error) {
    console.error(`Failed to approve order ${id}:`, error);

    await writeAuditEntry({
      actor: "admin",
      decision: "approve_failed",
      reason: `Admin approval of order ${id} failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      linkedOrderId: id,
    }).catch(() => {});

    return NextResponse.json(
      { error: `Failed to approve order: ${error instanceof Error ? error.message : "Unknown error"}` },
      { status: 500 }
    );
  }
}
