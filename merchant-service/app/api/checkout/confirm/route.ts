import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { confirmPaymentChallenge } from "../../../../services/paymentChallengeService";
import { captureRazorpayPayment } from "../../../../services/razorpayService";
import { writeAuditEntry } from "../../../../services/auditLogService";
import type { CheckoutConfirmRequest } from "../../../../../shared/types";

const prisma = new PrismaClient();

/**
 * POST /api/checkout/confirm
 *
 * Public endpoint (called by buyer-agent, no auth).
 * Accepts a CheckoutConfirmRequest with an orderRef, validates the
 * PaymentChallenge, captures the Razorpay payment, and marks the order
 * as COMPLETED.
 *
 * Error handling: if Razorpay capture fails, the Order stays in its
 * current status and a failure audit entry is written. The buyer agent
 * receives the specific Razorpay error. If DB write fails after
 * Razorpay capture succeeds, the webhook should reconcile eventually.
 */
export async function POST(request: NextRequest) {
  // ── Parse and validate request body ─────────────────────────────────────

  let body: CheckoutConfirmRequest;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON in request body" },
      { status: 400 }
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { success: false, error: "Request body must be a JSON object" },
      { status: 400 }
    );
  }

  const { orderRef } = body;

  if (typeof orderRef !== "string" || orderRef.trim().length === 0) {
    return NextResponse.json(
      { success: false, error: "orderRef is required and must be a non-empty string" },
      { status: 400 }
    );
  }

  try {
    // ── 1. Validate and confirm the payment challenge ───────────────────────

    let challenge;
    try {
      challenge = await confirmPaymentChallenge(orderRef);
    } catch (challengeError) {
      const message =
        challengeError instanceof Error
          ? challengeError.message
          : "Challenge validation failed";

      return NextResponse.json(
        { success: false, error: message },
        { status: 400 }
      );
    }

    // ── 2. Look up the Order by orderRef ────────────────────────────────────

    const order = await prisma.order.findUnique({
      where: { orderRef },
    });

    if (!order) {
      return NextResponse.json(
        { success: false, error: `Order not found for orderRef: ${orderRef}` },
        { status: 404 }
      );
    }

    if (order.status === "COMPLETED") {
      return NextResponse.json(
        { success: false, error: "Order already completed" },
        { status: 400 }
      );
    }

    if (order.status === "REJECTED") {
      return NextResponse.json(
        { success: false, error: "Order was rejected" },
        { status: 400 }
      );
    }

    if (!order.razorpayOrderId) {
      return NextResponse.json(
        { success: false, error: "No Razorpay order linked to this order" },
        { status: 400 }
      );
    }

    // ── 3. Capture the Razorpay payment ─────────────────────────────────────

    let captureResult;
    try {
      captureResult = await captureRazorpayPayment(
        order.razorpayOrderId,
        challenge.amount
      );
    } catch (captureError) {
      // Razorpay capture failed — write failure audit, return error to buyer agent.
      // The Order stays in its current status (PENDING or PENDING_APPROVAL).
      // The Razorpay order remains authorized but uncaptured — it will auto-expire.
      const message =
        captureError instanceof Error
          ? captureError.message
          : "Razorpay capture failed";

      await writeAuditEntry({
        actor: "razorpay",
        decision: "capture_failed",
        reason: `Payment capture failed for Razorpay order ${order.razorpayOrderId}: ${message}`,
        linkedOrderId: order.id,
      }).catch((auditErr) => {
        console.error("Failed to write capture_failed audit entry:", auditErr);
      });

      return NextResponse.json(
        {
          success: false,
          error: `Payment capture failed: ${message}`,
        },
        { status: 502 }
      );
    }

    // ── 4. Update Order status ──────────────────────────────────────────────

    try {
      await prisma.order.update({
        where: { id: order.id },
        data: {
          status: "COMPLETED",
          razorpayPaymentId: captureResult.paymentId,
        },
      });
    } catch (dbError) {
      // CRITICAL: Razorpay capture succeeded but DB update failed.
      // The webhook should eventually reconcile this — Razorpay will send
      // a payment.captured event that updates the Order.
      // Write a failure audit so the merchant knows to check manually.
      console.error(
        "CRITICAL: Razorpay capture succeeded but DB update failed:",
        dbError
      );

      await writeAuditEntry({
        actor: "razorpay",
        decision: "db_update_failed_after_capture",
        reason: `CRITICAL: Payment ${captureResult.paymentId} captured in Razorpay but DB update failed. Webhook should reconcile. Razorpay order: ${order.razorpayOrderId}`,
        linkedOrderId: order.id,
      }).catch((auditErr) => {
        console.error("Failed to write critical audit entry:", auditErr);
      });

      return NextResponse.json(
        {
          success: false,
          error: "Payment was captured but failed to update local database. The webhook will reconcile this.",
        },
        { status: 500 }
      );
    }

    // ── 5. Write razorpay actor audit entry ─────────────────────────────────

    await writeAuditEntry({
      actor: "razorpay",
      decision: "captured",
      reason: `Payment ${captureResult.paymentId} captured for order ${order.razorpayOrderId} — ${captureResult.amount} ${challenge.currency}`,
      linkedOrderId: order.id,
    }).catch((auditErr) => {
      // Audit write failure is non-critical — payment state is correct
      console.error("Failed to write captured audit entry:", auditErr);
    });

    // ── 6. Return success ───────────────────────────────────────────────────

    return NextResponse.json({
      success: true,
      order: {
        id: order.id,
        catalogItemId: order.catalogItemId,
        amount: order.amount,
        status: "COMPLETED",
        razorpayOrderId: order.razorpayOrderId,
        razorpayPaymentId: captureResult.paymentId,
        createdAt: order.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error("Checkout confirm error:", error);

    const message =
      error instanceof Error ? error.message : "Internal server error";

    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
